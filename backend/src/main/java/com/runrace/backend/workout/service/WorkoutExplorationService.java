package com.runrace.backend.workout.service;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
@RequiredArgsConstructor
public class WorkoutExplorationService {
  private static final int ALGORITHM_VERSION = 5;
  private static final String ROUTES = """
      select w.id, w.started_at_local, w.distance_m, w.exploration_revision, w.gps_distance_check, p.lines,
        case when w.gps_distance_check = 'V1_AMBIGUOUS_GAP'
          or (p.workout_id is null and (w.gps_distance_check is null or w.gps_distance_check = 'V1_MATCHED'))
          then coalesce(w.imported_route_json, w.path_json) end as route
      from workout_session w
      left join workout_exploration_projection p on p.workout_id = w.id
        and p.algorithm_version = ? and p.route_revision = w.exploration_revision
      where w.user_id = ?
        and (w.gps_distance_check is null or w.gps_distance_check in ('V1_MATCHED', 'V1_AMBIGUOUS_GAP')
          or w.id = ?)
        and (cast(? as bigint) is null or (w.started_at, w.id) <= (
          select target.started_at, target.id from workout_session target
          where target.id = ? and target.user_id = ?))
        and exists (select 1 from users where id = w.user_id and withdrawn_at is null)
        and (p.workout_id is not null or w.imported_route_json is not null
          or (jsonb_typeof(w.path_json) = 'array' and w.path_json <> '[]'::jsonb))
      order by w.started_at, w.id
      """;
  private static final String CACHE_ROUTE = """
      insert into workout_exploration_projection (workout_id, algorithm_version, route_revision, cells, lines)
      select w.id, ?, w.exploration_revision, '{}'::text[], input.lines
      from jsonb_to_recordset(cast(? as jsonb)) as input(id bigint, revision bigint, lines text[])
      join workout_session w on w.id = input.id and w.exploration_revision = input.revision
      where w.user_id = ?
      for share of w skip locked
      on conflict (workout_id, algorithm_version) do nothing
      """;

  private final JdbcTemplate jdbc;
  private final ObjectMapper mapper;

  private static final Exploration EMPTY = new Exploration(null, 0, 0, List.of(), List.of(), List.of(), null);

  public record Exploration(Workout workout, long totalMeters, int priorLineCount, List<String> network,
                            List<String> previous, List<String> discovered, String routeStatus) {}

  public record Workout(long id, String startedAtLocal, double distanceMeters, long newMeters) {}

  @Transactional
  public Exploration forUser(UUID userId, Long workoutId, boolean summary) {
    // Serialize cold builds for the same account. Lock the active user against withdrawal,
    // then lock only unchanged, newly projected workout rows while writing their summaries.
    jdbc.query("select pg_advisory_xact_lock(hashtextextended(?, 40231))", rs -> null, userId.toString());
    if (jdbc.query("select id from users where id = ? and withdrawn_at is null for share",
        ResultSet::next, userId) == Boolean.FALSE) return EMPTY;
    List<Projection> projections = new ArrayList<>();
    Exploration result = jdbc.query(connection -> {
      var statement = connection.prepareStatement(ROUTES);
      statement.setInt(1, ALGORITHM_VERSION);
      statement.setObject(2, userId);
      statement.setObject(3, workoutId);
      statement.setObject(4, workoutId);
      statement.setObject(5, workoutId);
      statement.setObject(6, userId);
      statement.setFetchSize(8);
      return statement;
    }, (ResultSetExtractor<Exploration>) rows -> aggregate(rows, projections, workoutId, summary));
    for (int i = 0; i < projections.size(); i += 128) {
      var batch = projections.subList(i, Math.min(i + 128, projections.size()));
      jdbc.update(CACHE_ROUTE, ALGORITHM_VERSION, mapper.writeValueAsString(batch), userId);
    }
    return result;
  }

  private record Projection(long id, long revision, String[] lines) {}

  private Exploration aggregate(ResultSet rows, List<Projection> projections, Long workoutId, boolean summary)
      throws SQLException {
    var coverage = new StreetCoverage();
    var network = new StreetCoverage.Lines();
    Workout selected = null;
    String routeStatus = null;
    StreetCoverage.Lines previous = null;
    StreetCoverage.Lines discovered = null;
    int priorLineCount = 0;
    while (rows.next()) {
      long id = rows.getLong("id");
      boolean target = workoutId != null && workoutId == id;
      var route = GpsExplorationRoute.read(mapper, rows.getString("route"),
          rows.getString("gps_distance_check"), rows.getInt("distance_m"));
      var stored = rows.getArray("lines");
      String[] lines;
      if (stored == null) {
        lines = route.json() == null ? new String[0] : ExplorationTrack.project(mapper, route.json(), route.breaks());
        if (route.json() != null) projections.add(new Projection(id, rows.getLong("exploration_revision"), lines));
      } else {
        lines = (String[]) stored.getArray();
        stored.free();
      }
      if (lines.length == 0) {
        if (target) {
          priorLineCount = network.encoded().size();
          if (route.status() != null) routeStatus = GpsExplorationRoute.Status.EXCLUDED.name();
        }
        continue;
      }
      boolean focused = workoutId == null || target;
      var old = focused && !summary ? new StreetCoverage.Lines() : null;
      var fresh = focused && !summary ? new StreetCoverage.Lines() : null;
      double before = coverage.meters();
      if (focused) priorLineCount = network.encoded().size();
      for (String line : lines) {
        coverage.add(line, summary ? null : network, old, fresh);
      }
      coverage.finishWorkout();
      if (focused) {
        routeStatus = route.status() == null ? null : route.status().name();
        selected = new Workout(id, rows.getObject("started_at_local", LocalDateTime.class).toString(),
            rows.getDouble("distance_m"), Math.round(coverage.meters() - before));
        previous = old;
        discovered = fresh;
      }
    }
    return new Exploration(selected, Math.round(coverage.meters()), priorLineCount, network.encoded(),
        previous == null ? List.of() : previous.encoded(), discovered == null ? List.of() : discovered.encoded(),
        routeStatus);
  }
}
