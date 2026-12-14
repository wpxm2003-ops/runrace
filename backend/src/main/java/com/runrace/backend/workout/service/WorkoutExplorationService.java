package com.runrace.backend.workout.service;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

@Service
@RequiredArgsConstructor
public class WorkoutExplorationService {
  private static final String ROUTES = """
      select id, started_at_local, path_json
      from workout_session
      where user_id = ? and workout_type <> 'INDOOR'
        and exists (select 1 from users where id = workout_session.user_id and withdrawn_at is null)
        and jsonb_typeof(path_json) = 'array' and path_json <> '[]'::jsonb
      order by started_at desc, id desc
      """;

  private final JdbcTemplate jdbc;
  private final ObjectMapper mapper;

  public record Exploration(Map<String, Integer> visits, List<String> latestNew, List<Workout> workouts) {}

  public record Workout(long id, String startedAtLocal, String center) {}

  @Transactional(readOnly = true)
  public Exploration forUser(UUID userId) {
    return jdbc.query(connection -> {
      var statement = connection.prepareStatement(ROUTES);
      statement.setObject(1, userId);
      // PostgreSQL uses a cursor within this transaction. Bound the number of raw routes buffered.
      statement.setFetchSize(8);
      return statement;
    }, this::aggregate);
  }

  private Exploration aggregate(ResultSet rows) throws SQLException {
    ObjectReader pointReader = mapper.readerFor(JsonNode.class).without(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    Map<String, Integer> visits = new LinkedHashMap<>();
    List<String> latestCells = List.of();
    List<Workout> workouts = new ArrayList<>();
    while (rows.next()) {
      Route route = readRoute(rows.getString("path_json"), pointReader);
      if (route.center() == null) continue;
      if (workouts.isEmpty()) latestCells = route.cells();
      for (String cell : route.cells()) visits.merge(cell, 1, Integer::sum);
      workouts.add(new Workout(rows.getLong("id"),
          rows.getObject("started_at_local", LocalDateTime.class).toString(), route.center()));
    }
    return new Exploration(visits, latestCells.stream().filter(cell -> visits.get(cell) == 1).toList(), workouts);
  }

  private Route readRoute(String pathJson, ObjectReader pointReader) {
    Map<String, Visit> cells = new LinkedHashMap<>();
    Point previous = null;
    String center = null;
    try (var parser = mapper.createParser(pathJson)) {
      if (parser.nextToken() != JsonToken.START_ARRAY) return new Route(null, List.of());
      while (parser.nextToken() != JsonToken.END_ARRAY) {
        Point point = Point.from(pointReader.readValue(parser));
        if (previous != null && point != null && !point.breakBefore()) {
          double meters = distance(previous.lat(), previous.lng(), point.lat(), point.lng());
          if (meters > 0 && meters <= 120 && plausibleSpeed(previous, point, meters)) {
            if (center == null) center = cellKey(previous.lat(), previous.lng());
            creditSegment(cells, previous, point, meters);
          }
        }
        previous = point;
      }
    }
    List<String> visited = cells.entrySet().stream()
        .filter(entry -> entry.getValue().meters >= 20 && entry.getValue().span >= 16)
        .map(Map.Entry::getKey)
        .toList();
    return new Route(visited.isEmpty() ? center : visited.get(visited.size() / 2), visited);
  }

  private static boolean plausibleSpeed(Point a, Point b, double meters) {
    return a.time() == null || b.time() == null || meters <= (b.time() - a.time()) * 0.012;
  }

  private static void creditSegment(Map<String, Visit> cells, Point a, Point b, double meters) {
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
      cells.computeIfAbsent(cellKey(lat, lng), key -> new Visit(lat, lng)).add(lat, lng, meters / steps);
    }
  }

  private static String cellKey(double lat, double lng) {
    int row = Math.min(89_999, (int) Math.floor(lat * 1000));
    return row + ":" + (int) Math.floor(wrapLongitude(lng) * 1000);
  }

  private static double wrapLongitude(double lng) {
    return lng >= 180 ? lng - 360 : lng < -180 ? lng + 360 : lng;
  }

  private static double distance(double lat1, double lng1, double lat2, double lng2) {
    double lat = Math.sin(Math.toRadians(lat2 - lat1) / 2);
    double lng = Math.sin(Math.toRadians(lng2 - lng1) / 2);
    double h = lat * lat + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * lng * lng;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
  }

  private record Route(String center, List<String> cells) {}

  private record Point(double lat, double lng, Long time, boolean breakBefore) {
    static Point from(JsonNode point) {
      JsonNode lat = point.path("lat");
      JsonNode lng = point.path("lng");
      if (!lat.isNumber() || !lng.isNumber()) return null;
      double latitude = lat.asDouble();
      double longitude = lng.asDouble();
      if (!Double.isFinite(latitude) || !Double.isFinite(longitude)
          || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
      JsonNode t = point.path("t");
      Long time = t.isIntegralNumber() && t.canConvertToLong() && t.asLong() >= 0 ? t.asLong() : null;
      JsonNode gap = point.path("breakBefore");
      return new Point(latitude, longitude, time, gap.isBoolean() && gap.asBoolean());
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
