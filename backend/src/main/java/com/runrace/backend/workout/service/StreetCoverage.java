package com.runrace.backend.workout.service;

import static com.runrace.backend.workout.domain.RoutePoint.distance;

import com.runrace.backend.workout.service.ExplorationTrack.Point;
import com.runrace.backend.workout.service.ExplorationTrack.Vector;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class StreetCoverage {
  private static final double SAMPLE_METERS = 4;
  private static final double CROSS_TRACK_METERS = 7;
  private static final double COS_MAX_ANGLE = Math.cos(Math.toRadians(30));
  private static final int CELL_METERS = 16;
  private static final long CELL_OFFSET = 400_000;

  private final Map<Long, List<Edge>> index = new HashMap<>();
  private double meters;

  double meters() { return meters; }

  void add(List<Point> line, Lines network, Lines old, Lines discovered) {
    for (int i = 1; i < line.size(); i++) {
      Point a = line.get(i - 1);
      Point b = line.get(i);
      double length = distance(a.lat(), a.lng(), b.lat(), b.lng());
      if (length < .05) continue;
      Vector vector = b.vector().minus(a.vector());
      Vector direction = vector.times(1 / Math.sqrt(vector.squared()));
      int count = (int) Math.ceil(length / SAMPLE_METERS);
      boolean sameStreet = covered(a.interpolate(b, .5 / count).vector(), direction);
      int start = 0;
      for (int j = 1; j < count; j++) {
        boolean next = covered(a.interpolate(b, (j + .5) / count).vector(), direction);
        if (next == sameStreet) continue;
        append(a, b, start, j, count, length, sameStreet, network, old, discovered);
        sameStreet = next;
        start = j;
      }
      append(a, b, start, count, count, length, sameStreet, network, old, discovered);
    }
    if (network != null) network.finish();
    if (old != null) old.finish();
    if (discovered != null) discovered.finish();
  }

  private void append(Point a, Point b, int start, int end, int count, double length,
      boolean sameStreet, Lines network, Lines old, Lines discovered) {
    Point from = a.interpolate(b, (double) start / count);
    Point to = a.interpolate(b, (double) end / count);
    if (sameStreet) {
      if (old != null) old.add(from, to);
      return;
    }
    meters += length * (end - start) / count;
    if (network != null) network.add(from, to);
    if (discovered != null) discovered.add(from, to);
    var edge = new Edge(from.vector(), to.vector());
    long previous = Long.MIN_VALUE;
    for (int i = start; i < end; i++) {
      Vector center = a.interpolate(b, (i + .5) / count).vector();
      long key = cellKey(cell(center.x()), cell(center.y()), cell(center.z()));
      if (key != previous) index.computeIfAbsent(key, unused -> new ArrayList<>()).add(edge);
      previous = key;
    }
  }

  private boolean covered(Vector point, Vector direction) {
    // The grid only finds candidates. Matching uses actual aligned line geometry, in either direction.
    double radius = CROSS_TRACK_METERS + SAMPLE_METERS / 2;
    for (long x = cell(point.x() - radius); x <= cell(point.x() + radius); x++) {
      for (long y = cell(point.y() - radius); y <= cell(point.y() + radius); y++) {
        for (long z = cell(point.z() - radius); z <= cell(point.z() + radius); z++) {
          var candidates = index.get(cellKey(x, y, z));
          if (candidates == null) continue;
          for (Edge edge : candidates) if (edge.matches(point, direction)) return true;
        }
      }
    }
    return false;
  }

  private static long cell(double coordinate) { return (long) Math.floor(coordinate / CELL_METERS) + CELL_OFFSET; }

  private static long cellKey(long x, long y, long z) { return (x << 40) | (y << 20) | z; }

  private record Edge(Vector start, Vector direction, double length) {
    Edge(Vector start, Vector end) {
      this(start, end.minus(start).times(1 / Math.sqrt(end.minus(start).squared())),
          Math.sqrt(end.minus(start).squared()));
    }

    boolean matches(Vector point, Vector heading) {
      if (Math.abs(direction.dot(heading)) < COS_MAX_ANGLE) return false;
      Vector delta = point.minus(start);
      double along = delta.dot(direction);
      return along >= -.5 && along <= length + .5
          && delta.minus(direction.times(along)).squared() <= CROSS_TRACK_METERS * CROSS_TRACK_METERS;
    }
  }

  static final class Lines {
    private final List<Point> current = new ArrayList<>();
    private final List<String> encoded = new ArrayList<>();

    void add(Point start, Point end) {
      if (!current.isEmpty() && !current.getLast().equals(start)) finish();
      if (current.isEmpty()) current.add(start);
      current.add(end);
    }

    void finish() {
      if (current.isEmpty()) return;
      encoded.add(ExplorationTrack.encode(current));
      current.clear();
    }

    List<String> encoded() { return encoded; }
  }
}
