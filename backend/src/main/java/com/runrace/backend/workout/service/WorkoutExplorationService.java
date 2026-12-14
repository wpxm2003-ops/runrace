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
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.ObjectMapper;

@Service
@RequiredArgsConstructor
public class WorkoutExplorationService {
  private static final String ROUTES = """
      select id, started_at_local, path_json
      from workout_session
      where user_id = ?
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
    Map<Cell, Integer> visits = new LinkedHashMap<>();
    List<Cell> latestCells = List.of();
    List<Workout> workouts = new ArrayList<>();
    while (rows.next()) {
      Route route = readRoute(rows.getString("path_json"));
      if (route.center() == null) continue;
      if (workouts.isEmpty()) latestCells = route.cells();
      for (Cell cell : route.cells()) visits.merge(cell, 1, Integer::sum);
      workouts.add(new Workout(rows.getLong("id"),
          rows.getObject("started_at_local", LocalDateTime.class).toString(), route.center().key()));
    }
    Map<String, Integer> grid = new LinkedHashMap<>();
    visits.forEach((cell, count) -> grid.put(cell.key(), count));
    return new Exploration(grid, latestCells.stream().filter(cell -> visits.get(cell) == 1).map(Cell::key).toList(), workouts);
  }

  private Route readRoute(String pathJson) {
    Map<Cell, Visit> cells = new LinkedHashMap<>();
    Point previous = null;
    Cell center = null;
    try (var parser = mapper.createParser(pathJson)) {
      if (parser.nextToken() != JsonToken.START_ARRAY) return new Route(null, List.of());
      while (parser.nextToken() != JsonToken.END_ARRAY) {
        Point point = Point.read(parser);
        if (previous != null && point != null && !point.breakBefore()) {
          double meters = distance(previous.lat(), previous.lng(), point.lat(), point.lng());
          if (meters > 0 && meters <= 120 && plausibleSpeed(previous, point, meters)) {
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
    return new Route(visited.isEmpty() ? center : visited.get(visited.size() / 2), visited);
  }

  private static boolean plausibleSpeed(Point a, Point b, double meters) {
    return !Double.isFinite(a.time()) || !Double.isFinite(b.time()) || meters <= (b.time() - a.time()) * 0.012;
  }

  private static void creditSegment(Map<Cell, Visit> cells, Point a, Point b, double meters) {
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

  private static double distance(double lat1, double lng1, double lat2, double lng2) {
    double lat = Math.sin(Math.toRadians(lat2 - lat1) / 2);
    double lng = Math.sin(Math.toRadians(lng2 - lng1) / 2);
    double h = lat * lat + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * lng * lng;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
  }

  private record Cell(int row, int col) {
    static Cell at(double lat, double lng) {
      return new Cell(Math.min(89_999, (int) Math.floor(lat * 1000)), (int) Math.floor(wrapLongitude(lng) * 1000));
    }

    String key() {
      return row + ":" + col;
    }
  }

  private record Route(Cell center, List<Cell> cells) {}

  private record Point(double lat, double lng, double time, boolean breakBefore) {
    static Point read(JsonParser parser) {
      if (parser.currentToken() != JsonToken.START_OBJECT) {
        parser.skipChildren();
        return null;
      }
      double lat = Double.NaN;
      double lng = Double.NaN;
      double time = Double.NaN;
      boolean gap = false;
      // The stored path can be long. Read the four relevant fields without allocating a tree per point.
      while (parser.nextToken() == JsonToken.PROPERTY_NAME) {
        String field = parser.currentName();
        JsonToken value = parser.nextToken();
        switch (field) {
          case "lat" -> { if (value.isNumeric()) lat = parser.getDoubleValue(); }
          case "lng" -> { if (value.isNumeric()) lng = parser.getDoubleValue(); }
          case "t" -> { if (value == JsonToken.VALUE_NUMBER_INT) time = parser.getDoubleValue(); }
          case "breakBefore" -> gap = value == JsonToken.VALUE_TRUE;
          default -> { }
        }
        parser.skipChildren();
      }
      if (!Double.isFinite(lat) || !Double.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      return new Point(lat, lng, time >= 0 ? time : Double.NaN, gap);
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
