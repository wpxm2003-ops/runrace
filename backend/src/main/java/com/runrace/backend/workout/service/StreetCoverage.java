package com.runrace.backend.workout.service;

import static com.runrace.backend.workout.domain.RoutePoint.distance;
import static com.runrace.backend.workout.service.ExplorationTrack.LOW_ACCURACY;
import static com.runrace.backend.workout.service.ExplorationTrack.UNKNOWN_ACCURACY;

import com.runrace.backend.workout.service.ExplorationTrack.Point;
import com.runrace.backend.workout.service.ExplorationTrack.Track;
import com.runrace.backend.workout.service.ExplorationTrack.Vector;
import java.util.ArrayList;
import java.util.BitSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class StreetCoverage {
  private static final double SAMPLE_METERS = 4;
  private static final double CROSS_TRACK_METERS = 7;
  private static final double NEAR_TRACK_METERS = 9;
  private static final double LOW_ACCURACY_TRACK_METERS = 12;
  private static final double MAX_AMBIGUOUS_RUN_METERS = 32;
  private static final double CENTERLINE_ALIGNMENT_METERS = 3;
  private static final double COS_MAX_ANGLE = Math.cos(Math.toRadians(30));
  private static final int CELL_METERS = 16;
  private static final long CELL_OFFSET = 400_000;

  private final Map<Long, List<Edge>> index = new HashMap<>();
  private double meters;

  double meters() { return meters; }

  void add(Track track, Lines network, Lines old, Lines discovered) {
    var segments = new ArrayList<Segment>(track.points().size() - 1);
    for (int i = 1; i < track.points().size(); i++) {
      Point a = track.points().get(i - 1);
      Point b = track.points().get(i);
      double length = distance(a.lat(), a.lng(), b.lat(), b.lng());
      if (length < .05) continue;
      Vector vector = b.vector().minus(a.vector());
      Vector direction = vector.times(1 / Math.sqrt(vector.squared()));
      segments.add(new Segment(a, b, direction, length, (int) Math.ceil(length / SAMPLE_METERS),
          track.accuracyAt(i - 1)));
    }

    var previous = classify(segments);
    double metersBeforeTrack = meters;
    int offset = 0;
    for (Segment segment : segments) {
      // Also recognize retracing within this chain, using only sections already credited.
      boolean hasAdded = meters > metersBeforeTrack;
      boolean sameStreet = isPrevious(segment, 0, previous, offset, hasAdded);
      int start = 0;
      for (int j = 1; j < segment.count; j++) {
        boolean next = isPrevious(segment, j, previous, offset, hasAdded);
        if (next == sameStreet) continue;
        append(segment, start, j, sameStreet, network, old, discovered);
        sameStreet = next;
        start = j;
      }
      append(segment, start, segment.count, sameStreet, network, old, discovered);
      offset += segment.count;
    }
    if (network != null) network.finish();
    if (old != null) old.finish();
    if (discovered != null) discovered.finish();
  }

  private BitSet classify(List<Segment> segments) {
    var previous = new BitSet();
    if (index.isEmpty()) return previous;
    int sample = 0;
    int lastMatch = -1;
    Edge entry = null;
    Vector entryPoint = null;
    double nearbyMeters = 0;
    for (Segment segment : segments) {
      for (int i = 0; i < segment.count; i++, sample++) {
        Vector point = segment.at(i + .5).vector();
        Match match = lookup(segment, point, true);
        if (match.edge != null) {
          // A heading change or brief excursion can follow the same street if it rejoins
          // aligned coverage on both ends and stays near covered geometry throughout.
          int start = entry != null && lastMatch + 1 < sample && nearbyMeters <= MAX_AMBIGUOUS_RUN_METERS
              && entry.connectedTo(match.edge, entryPoint, point) ? lastMatch + 1 : sample;
          previous.set(start, sample + 1);
          lastMatch = sample;
          entry = match.edge;
          entryPoint = point;
          nearbyMeters = 0;
        } else if (match.nearby) {
          nearbyMeters += segment.length / segment.count;
        } else {
          // In particular, do not infer coverage across a hole in the old route.
          entry = null;
        }
      }
    }
    return previous;
  }

  private boolean isPrevious(Segment segment, int i, BitSet previous, int offset, boolean hasAdded) {
    return previous.get(offset + i)
        || hasAdded && lookup(segment, segment.at(i + .5).vector(), false).edge != null;
  }

  private record Segment(Point a, Point b, Vector direction, double length, int count, int accuracy) {
    Point at(double sample) {
      return a.interpolate(b, sample / count);
    }
  }

  private void append(Segment segment, int start, int end,
      boolean sameStreet, Lines network, Lines old, Lines discovered) {
    Point from = segment.at(start);
    Point to = segment.at(end);
    if (sameStreet) {
      if (old != null) old.add(from, to);
      return;
    }
    meters += segment.length * (end - start) / segment.count;
    if (network != null) network.add(from, to);
    if (discovered != null) discovered.add(from, to);
    var edge = new Edge(from.vector(), to.vector(), segment.accuracy);
    long previous = Long.MIN_VALUE;
    for (int i = start; i < end; i++) {
      Vector center = segment.at(i + .5).vector();
      long key = cellKey(cell(center.x()), cell(center.y()), cell(center.z()));
      if (key != previous) index.computeIfAbsent(key, unused -> new ArrayList<>()).add(edge);
      previous = key;
    }
  }

  private record Match(Edge edge, boolean nearby) {
    private static final Match NONE = new Match(null, false);
    private static final Match NEARBY = new Match(null, true);
  }

  private Match lookup(Segment segment, Vector point, boolean allowNearby) {
    // Include the distance from the nearest index sample to a segment endpoint.
    double radius = (allowNearby ? LOW_ACCURACY_TRACK_METERS : CROSS_TRACK_METERS) + SAMPLE_METERS / 2;
    long maxX = cell(point.x() + radius);
    long maxY = cell(point.y() + radius);
    long maxZ = cell(point.z() + radius);
    Match best = Match.NONE;
    for (long x = cell(point.x() - radius); x <= maxX; x++) {
      for (long y = cell(point.y() - radius); y <= maxY; y++) {
        for (long z = cell(point.z() - radius); z <= maxZ; z++) {
          var candidates = index.get(cellKey(x, y, z));
          if (candidates == null) continue;
          for (Edge edge : candidates) {
            double separation = edge.separationSquared(point);
            double alignedLimit = alignedLimit(segment.accuracy, edge.accuracy);
            if (separation <= alignedLimit * alignedLimit
                && Math.abs(edge.direction.dot(segment.direction)) >= COS_MAX_ANGLE) return new Match(edge, true);
            if (allowNearby && best == Match.NONE) {
              double nearbyLimit = alignedLimit < CROSS_TRACK_METERS ? alignedLimit
                  : segment.accuracy == LOW_ACCURACY || edge.accuracy == LOW_ACCURACY
                      ? LOW_ACCURACY_TRACK_METERS : NEAR_TRACK_METERS;
              if (separation <= nearbyLimit * nearbyLimit) best = Match.NEARBY;
            }
          }
        }
      }
    }
    return best;
  }

  private static double alignedLimit(int current, int historical) {
    // A narrower corridor requires good, sufficiently dense observations on both routes.
    if (current == UNKNOWN_ACCURACY || historical == UNKNOWN_ACCURACY) return CROSS_TRACK_METERS;
    return Math.clamp(1 + current + historical, 3, CROSS_TRACK_METERS);
  }

  private static long cell(double coordinate) { return (long) Math.floor(coordinate / CELL_METERS) + CELL_OFFSET; }

  private static long cellKey(long x, long y, long z) { return (x << 40) | (y << 20) | z; }

  private record Edge(Vector start, Vector direction, double length, int accuracy) {
    Edge(Vector start, Vector end, int accuracy) {
      this(start, end.minus(start).times(1 / Math.sqrt(end.minus(start).squared())),
          Math.sqrt(end.minus(start).squared()), accuracy);
    }

    double separationSquared(Vector point) {
      Vector delta = point.minus(start);
      double along = delta.dot(direction);
      if (along < -.5 || along > length + .5) return Double.POSITIVE_INFINITY;
      return delta.minus(direction.times(along)).squared();
    }

    boolean connectedTo(Edge other, Vector entry, Vector exit) {
      if (this == other) return true;
      Vector end = start.plus(direction.times(length));
      Vector otherEnd = other.start.plus(other.direction.times(other.length));
      // A shared vertex supports a corner. The small allowance covers quantization.
      if (start.minus(other.start).squared() <= 1 || start.minus(otherEnd).squared() <= 1
          || end.minus(other.start).squared() <= 1 || end.minus(otherEnd).squared() <= 1) return true;
      // Overlapping projections can have different endpoints. Keep a connector between
      // two parallel streets if the historical centerlines at its anchors are separate.
      double limit = CENTERLINE_ALIGNMENT_METERS * CENTERLINE_ALIGNMENT_METERS;
      return Math.abs(direction.dot(other.direction)) >= COS_MAX_ANGLE
          && other.crossTrackSquared(project(entry)) <= limit && crossTrackSquared(other.project(exit)) <= limit;
    }

    private Vector project(Vector point) {
      return start.plus(direction.times(Math.clamp(point.minus(start).dot(direction), 0, length)));
    }

    private double crossTrackSquared(Vector point) {
      Vector delta = point.minus(start);
      return delta.minus(direction.times(delta.dot(direction))).squared();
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
