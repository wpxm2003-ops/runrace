package com.runrace.backend.workout.service;

import static com.runrace.backend.workout.domain.RoutePoint.distance;

import com.runrace.backend.workout.domain.RoutePoint;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.BitSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.ObjectMapper;

@Service
@RequiredArgsConstructor
public class LegacyWorkoutExplorationService {
  private static final int ALGORITHM_VERSION = 1;
  private static final String ROUTES = """
      select w.id, w.started_at_local, w.distance_m, w.gps_distance_check, w.exploration_revision, p.cells,
        case when p.workout_id is null then coalesce(w.imported_route_json, w.path_json) end as route
      from workout_session w
      left join workout_exploration_projection p on p.workout_id = w.id
        and p.algorithm_version = ? and p.route_revision = w.exploration_revision
      where w.user_id = ?
        and (w.gps_distance_check is null or w.gps_distance_check in ('V1_MATCHED', 'V1_AMBIGUOUS_GAP'))
        and exists (select 1 from users where id = w.user_id and withdrawn_at is null)
        and (p.workout_id is not null or w.imported_route_json is not null
          or (jsonb_typeof(w.path_json) = 'array' and w.path_json <> '[]'::jsonb))
      order by w.started_at desc, w.id desc
      """;
  private static final String CACHE_ROUTE = """
      insert into workout_exploration_projection (workout_id, algorithm_version, route_revision, cells)
      select w.id, ?, w.exploration_revision, input.cells
      from jsonb_to_recordset(cast(? as jsonb)) as input(id bigint, revision bigint, cells text[])
      join workout_session w on w.id = input.id and w.exploration_revision = input.revision
      where w.user_id = ?
      for share of w skip locked
      on conflict (workout_id, algorithm_version) do nothing
      """;

  private final JdbcTemplate jdbc;
  private final ObjectMapper mapper;

  public record Exploration(Map<String, Integer> visits, List<String> latestNew, List<Workout> workouts) {}

  public record Workout(long id, String startedAtLocal, String center) {}

  @Transactional
  public Exploration forUser(UUID userId) {
    // Serialize cold builds for the same account. Lock the active user against withdrawal,
    // then lock only unchanged, newly projected workout rows while writing their summaries.
    jdbc.query("select pg_advisory_xact_lock(hashtextextended(?, 40231))", rs -> null, userId.toString());
    if (jdbc.query("select id from users where id = ? and withdrawn_at is null for share",
        ResultSet::next, userId) == Boolean.FALSE) return new Exploration(Map.of(), List.of(), List.of());
    List<Projection> projections = new ArrayList<>();
    Exploration result = jdbc.query(connection -> {
      var statement = connection.prepareStatement(ROUTES);
      statement.setInt(1, ALGORITHM_VERSION);
      statement.setObject(2, userId);
      statement.setFetchSize(8);
      return statement;
    }, (ResultSetExtractor<Exploration>) rows -> aggregate(rows, projections));
    for (int i = 0; i < projections.size(); i += 128) {
      var batch = projections.subList(i, Math.min(i + 128, projections.size()));
      jdbc.update(CACHE_ROUTE, ALGORITHM_VERSION, mapper.writeValueAsString(batch), userId);
    }
    return result;
  }

  private record Projection(long id, long revision, String[] cells) {}

  private Exploration aggregate(ResultSet rows, List<Projection> projections) throws SQLException {
    Map<String, Integer> visits = new LinkedHashMap<>();
    List<String> latestCells = List.of();
    List<Workout> workouts = new ArrayList<>();
    while (rows.next()) {
      long id = rows.getLong("id");
      var stored = rows.getArray("cells");
      String[] cells;
      if (stored == null) {
        var route = GpsExplorationRoute.read(mapper, rows.getString("route"),
            rows.getString("gps_distance_check"), rows.getInt("distance_m"));
        if (route.json() == null) continue;
        cells = readRoute(route.json(), route.breaks());
        projections.add(new Projection(id, rows.getLong("exploration_revision"), cells));
      } else {
        cells = (String[]) stored.getArray();
        stored.free();
      }
      if (cells.length == 0) continue;
      if (workouts.isEmpty()) latestCells = Arrays.asList(cells).subList(1, cells.length);
      for (int i = 1; i < cells.length; i++) visits.merge(cells[i], 1, Integer::sum);
      workouts.add(new Workout(id, rows.getObject("started_at_local", LocalDateTime.class).toString(), cells[0]));
    }
    return new Exploration(visits, latestCells.stream().filter(cell -> visits.get(cell) == 1).toList(), workouts);
  }

  private String[] readRoute(String pathJson, BitSet breaks) {
    Map<Cell, Visit> cells = new LinkedHashMap<>();
    RoutePoint previous = null;
    Cell center = null;
    int index = 0;
    try (var parser = mapper.createParser(pathJson)) {
      if (parser.nextToken() != JsonToken.START_ARRAY) return new String[0];
      while (parser.nextToken() != JsonToken.END_ARRAY) {
        RoutePoint point = RoutePoint.read(parser, false);
        boolean uncertain = breaks.get(index++);
        if (previous != null && point != null && !uncertain && !point.breakBefore()) {
          double meters = previous.distanceTo(point);
          if (meters > 0 && RoutePoint.withinGap(meters) && plausibleSpeed(previous, point, meters)) {
            if (center == null) center = Cell.at(previous.lat(), previous.lng());
            creditSegment(cells, previous, point, meters);
          }
        }
        previous = point;
      }
    }
    List<Cell> visited = cells.entrySet().stream()
        .filter(entry -> entry.getValue().meters >= 20 && entry.getValue().span >= 16)
        .map(Map.Entry::getKey)
        .toList();
    if (center == null) return new String[0];
    String[] result = new String[visited.size() + 1];
    result[0] = (visited.isEmpty() ? center : visited.get(visited.size() / 2)).key();
    for (int i = 0; i < visited.size(); i++) result[i + 1] = visited.get(i).key();
    return result;
  }

  private static boolean plausibleSpeed(RoutePoint a, RoutePoint b, double meters) {
    return !Double.isFinite(a.time()) || !Double.isFinite(b.time()) || meters <= (b.time() - a.time()) * 0.012;
  }

  private static void creditSegment(Map<Cell, Visit> cells, RoutePoint a, RoutePoint b, double meters) {
    int steps = (int) Math.ceil(meters / 4);
    double longitudeDelta = wrapLongitude(b.lng() - a.lng());
    // Credit only interior movement and require both distance and displacement within each cell.
    // Dense GPS traces still contribute. Pauses, disconnected points and boundary jitter do not.
    for (int i = 0; i < steps; i++) {
      double fraction = (i + 0.5) / steps;
      double lat = a.lat() + (b.lat() - a.lat()) * fraction;
      double lng = wrapLongitude(a.lng() + longitudeDelta * fraction);
      double latInside = lat * 1000 - Math.floor(lat * 1000);
      double lngInside = lng * 1000 - Math.floor(lng * 1000);
      double lngMargin = 0.09 / Math.cos(Math.toRadians(lat));
      if (latInside < 0.09 || latInside > 0.91 || lngInside < lngMargin || lngInside > 1 - lngMargin) continue;
      cells.computeIfAbsent(Cell.at(lat, lng), key -> new Visit(lat, lng)).add(lat, lng, meters / steps);
    }
  }

  private static double wrapLongitude(double lng) {
    return lng >= 180 ? lng - 360 : lng < -180 ? lng + 360 : lng;
  }

  private record Cell(int row, int col) {
    static Cell at(double lat, double lng) {
      return new Cell(Math.min(89_999, (int) Math.floor(lat * 1000)), (int) Math.floor(wrapLongitude(lng) * 1000));
    }

    String key() {
      return row + ":" + col;
    }
  }

  private static final class Visit {
    private final double firstLat;
    private final double firstLng;
    private double meters;
    private double span;

    Visit(double lat, double lng) {
      firstLat = lat;
      firstLng = lng;
    }

    void add(double lat, double lng, double length) {
      meters += length;
      if (span < 16) span = Math.max(span, distance(firstLat, firstLng, lat, lng));
    }
  }
}
