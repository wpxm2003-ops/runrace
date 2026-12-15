package com.runrace.backend.workout.service;

import static com.runrace.backend.workout.domain.RoutePoint.distance;
import static com.runrace.backend.workout.service.ExplorationTrack.LOW_ACCURACY;
import static com.runrace.backend.workout.service.ExplorationTrack.UNKNOWN_ACCURACY;

import com.runrace.backend.workout.service.ExplorationTrack.Point;
import com.runrace.backend.workout.service.ExplorationTrack.Track;
import com.runrace.backend.workout.service.ExplorationTrack.Vector;
import java.util.ArrayList;
import java.util.BitSet;
import java.util.Collection;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class StreetCoverage {
  static final double MIN_DISCOVERY_METERS = 50;
  // Allow for floating-point arithmetic on the unrounded spherical distances.
  private static final double DISTANCE_EPSILON = 1e-9;
  private static final double SAMPLE_METERS = 4;
  private static final double CROSS_TRACK_METERS = 7;
  private static final double NEAR_TRACK_METERS = 9;
  private static final double LOW_ACCURACY_TRACK_METERS = 12;
  private static final double POLYLINE_ROUNDING_METERS = .16;
  private static final double MAX_AMBIGUOUS_RUN_METERS = 32;
  private static final double MAX_SUPPORTED_RUN_METERS = 64;
  private static final double OBSERVATION_INTERVAL_METERS = 8;
  private static final double MAX_OBSERVATION_SHIFT_METERS = 4;
  private static final double JOIN_METERS = 2;
  private static final double MAX_CORNER_LEG_METERS = NEAR_TRACK_METERS;
  private static final double CENTERLINE_ALIGNMENT_METERS = 3;
  private static final double MAX_PROJECTED_STEP_METERS = 2.5 * SAMPLE_METERS;
  private static final double COS_MAX_ANGLE = Math.cos(Math.toRadians(30));
  private static final int CELL_METERS = 16;
  private static final long CELL_OFFSET = 400_000;

  private final Map<Long, List<Edge>> index = new HashMap<>();
  private final Map<Observation, Vector> pendingObservations = new IdentityHashMap<>();
  private final Map<String, Map<Observation, Vector>> exactReplays = new HashMap<>();
  private double meters;

  double meters() { return meters; }

  void finishWorkout() {
    // Each local interval gets at most one vote from a workout. Apply those votes
    // after all of its chains are classified so they only affect future workouts.
    pendingObservations.forEach(Observation::add);
    pendingObservations.clear();
  }

  void add(String line, Lines network, Lines old, Lines discovered) {
    add(line, network, old, discovered, MIN_DISCOVERY_METERS);
  }

  void add(String line, Lines network, Lines old, Lines discovered, double minimumMeters) {
    String matchingLine = ExplorationTrack.matchingLine(line);
    if (exactReplays.containsKey(matchingLine)) {
      var recorded = exactReplays.get(matchingLine);
      if (recorded == null) {
        // The second pass can observe all the geometry credited on the first pass.
        recorded = new IdentityHashMap<>();
        classify(segments(ExplorationTrack.decodeTrack(line)), recorded);
        exactReplays.put(matchingLine, recorded);
      }
      recorded.forEach(pendingObservations::putIfAbsent);
      if (old != null) old.encoded().add(ExplorationTrack.publicLine(line));
      return;
    }
    exactReplays.put(matchingLine, null);
    var segments = segments(ExplorationTrack.decodeTrack(line));
    var previous = classify(segments, pendingObservations);
    var run = new DiscoveryRun();
    boolean hasAdded = false;
    int offset = 0;
    for (Segment segment : segments) {
      // Recognize retracing exactly as before, including observations below the credit threshold.
      boolean sameStreet = isPrevious(segment, 0, previous, offset, hasAdded);
      int start = 0;
      for (int j = 1; j < segment.count; j++) {
        boolean next = isPrevious(segment, j, previous, offset, hasAdded);
        if (next == sameStreet) continue;
        append(segment, start, j, sameStreet, network, old, discovered, run, minimumMeters);
        sameStreet = next;
        start = j;
      }
      append(segment, start, segment.count, sameStreet, network, old, discovered, run, minimumMeters);
      hasAdded |= start > 0 || !sameStreet;
      offset += segment.count;
    }
    flush(run, network, old, discovered, minimumMeters);
    if (network != null) network.finish();
    if (old != null) old.finish();
    if (discovered != null) discovered.finish();
  }

  private static List<Segment> segments(Track track) {
    var segments = new ArrayList<Segment>(track.points().size() - 1);
    for (int i = 1; i < track.points().size(); i++) {
      Point a = track.points().get(i - 1);
      Point b = track.points().get(i);
      double length = distance(a.lat(), a.lng(), b.lat(), b.lng());
      if (length < .05) continue;
      Vector vector = b.vector().minus(a.vector());
      Vector direction = vector.times(1 / Math.sqrt(vector.squared()));
      segments.add(new Segment(a, b, direction, length, (int) Math.ceil(length / SAMPLE_METERS),
          track.accuracyAt(i - 1), track.lengthAt(i - 1, length)));
    }

    return segments;
  }

  private BitSet classify(List<Segment> segments, Map<Observation, Vector> observations) {
    var previous = new BitSet();
    if (index.isEmpty()) return previous;
    int sample = 0;
    int lastMatch = -1;
    GapSample entry = null;
    var gap = new ArrayList<GapSample>();
    double unmatchedMeters = 0;
    for (Segment segment : segments) {
      for (int i = 0; i < segment.count; i++, sample++) {
        Vector point = segment.at(i + .5).vector();
        Hit anchor = aligned(segment, point);
        if (anchor != null) {
          if (entry != null && !gap.isEmpty() && completesGap(entry, gap,
              new GapSample(point, segment), unmatchedMeters)) {
            previous.set(lastMatch + 1, sample);
          }
          previous.set(sample);
          lastMatch = sample;
          entry = new GapSample(point, segment);
          unmatchedMeters = 0;
          gap.clear();
          remember(anchor, point, observations);
        } else if (entry != null) {
          unmatchedMeters += segment.length / segment.count;
          if (unmatchedMeters > MAX_SUPPORTED_RUN_METERS) {
            entry = null;
            gap.clear();
          } else {
            gap.add(new GapSample(point, segment));
          }
        }
      }
    }
    return previous;
  }

  private boolean isPrevious(Segment segment, int i, BitSet previous, int offset, boolean hasAdded) {
    return previous.get(offset + i)
        || hasAdded && aligned(segment, segment.at(i + .5).vector()) != null;
  }

  private record Segment(Point a, Point b, Vector direction, double length, int count, int accuracy,
                         double observedLength) {
    Point at(double sample) {
      return a.interpolate(b, sample / count);
    }
  }

  private void append(Segment segment, int start, int end,
      boolean sameStreet, Lines network, Lines old, Lines discovered, DiscoveryRun run, double minimumMeters) {
    Point from = segment.at(start);
    Point to = segment.at(end);
    if (sameStreet) {
      flush(run, network, old, discovered, minimumMeters);
      if (old != null) old.add(from, to);
      return;
    }
    run.meters += (minimumMeters == 0 ? segment.length : segment.observedLength) * (end - start) / segment.count;
    if (network != null || old != null || discovered != null) run.spans.add(new Span(from, to));
    // Matching and corroboration use all of the geometry the GPS classifier found.
    // Discovery credit and map color are decided together after the continuous run ends.
    var edge = new Edge(from.vector(), to.vector(), segment.accuracy);
    long previous = Long.MIN_VALUE;
    for (int i = start; i < end; i++) {
      Vector center = segment.at(i + .5).vector();
      long key = cellKey(cell(center.x()), cell(center.y()), cell(center.z()));
      if (key != previous) index.computeIfAbsent(key, unused -> new ArrayList<>()).add(edge);
      previous = key;
    }
  }

  private record Span(Point from, Point to) {}

  private static final class DiscoveryRun {
    private final List<Span> spans = new ArrayList<>();
    private double meters;
  }

  private void flush(DiscoveryRun run, Lines network, Lines old, Lines discovered, double minimumMeters) {
    if (run.meters == 0) return;
    if (run.meters + DISTANCE_EPSILON >= minimumMeters) {
      meters += run.meters;
      if (old != null) old.finish();
      for (Span span : run.spans) {
        if (network != null) network.add(span.from, span.to);
        if (discovered != null) discovered.add(span.from, span.to);
      }
      if (network != null) network.finish();
      if (discovered != null) discovered.finish();
    } else if (old != null) {
      for (Span span : run.spans) old.add(span.from, span.to);
    }
    run.spans.clear();
    run.meters = 0;
  }

  private void remember(Hit hit, Vector point, Map<Observation, Vector> observations) {
    // Store observations from direct matches only. A recovered gap cannot move
    // the credited geometry or become evidence for another wider recovery.
    double length = Math.sqrt(hit.separation);
    Vector offset = point.minus(hit.center).times(length > MAX_OBSERVATION_SHIFT_METERS
        ? MAX_OBSERVATION_SHIFT_METERS / length : 1);
    observations.putIfAbsent(hit.edge.observation(hit.along, true), offset);
  }

  private record GapSample(Vector point, Segment segment) {}

  private record Progress(Hit hit, double meters, double observedMeters) {}

  private boolean completesGap(GapSample entry, List<GapSample> gap, GapSample exit, double unmatchedMeters) {
    // At junctions the closest aligned edge may be on a different street. Try the
    // locally plausible anchors and keep only paths that advance through each sample.
    var reachable = candidates(entry, false).stream().map(hit -> new Progress(hit, 0, 0)).toList();
    Vector direction = entry.segment.direction;
    for (GapSample sample : gap) {
      var next = new ArrayList<Progress>();
      for (Hit hit : candidates(sample, true)) {
        double observed = hit.edge.supports(hit, sample.point) ? sample.segment.length / sample.segment.count : 0;
        Progress best = null;
        for (Progress previous : reachable) {
          double step = previous.hit.advanceTo(hit, direction, sample.segment.direction);
          if (Double.isNaN(step)) continue;
          double observedMeters = previous.observedMeters + observed;
          double meters = previous.meters + step;
          if (best == null || observedMeters > best.observedMeters
              || observedMeters == best.observedMeters && meters > best.meters) {
            best = new Progress(hit, meters, observedMeters);
          }
        }
        if (best != null) next.add(best);
      }
      if (next.isEmpty()) return false;
      reachable = next;
      direction = sample.segment.direction;
    }
    for (Hit anchor : candidates(exit, false)) {
      for (Progress previous : reachable) {
        double step = previous.hit.advanceTo(anchor, direction, exit.segment.direction);
        if (previous.meters + step >= unmatchedMeters * .65
            && (unmatchedMeters <= MAX_AMBIGUOUS_RUN_METERS || previous.observedMeters >= unmatchedMeters * .75)) {
          return true;
        }
      }
    }
    return false;
  }

  private Hit aligned(Segment segment, Vector point) {
    return lookup(segment, point, false, null);
  }

  private Collection<Hit> candidates(GapSample sample, boolean nearby) {
    var candidates = new LinkedHashMap<Edge, Hit>();
    lookup(sample.segment, sample.point, nearby, candidates);
    return candidates.values();
  }

  private Hit lookup(Segment segment, Vector point, boolean nearby, Map<Edge, Hit> candidatesOut) {
    // The index stores sample midpoints, up to half a sample from the endpoints.
    double nearbyLimit = LOW_ACCURACY_TRACK_METERS + POLYLINE_ROUNDING_METERS;
    double radius = (nearby ? nearbyLimit : CROSS_TRACK_METERS) + SAMPLE_METERS / 2;
    long maxX = cell(point.x() + radius);
    long maxY = cell(point.y() + radius);
    long maxZ = cell(point.z() + radius);
    Hit aligned = null;
    for (long x = cell(point.x() - radius); x <= maxX; x++) {
      for (long y = cell(point.y() - radius); y <= maxY; y++) {
        for (long z = cell(point.z() - radius); z <= maxZ; z++) {
          var candidates = index.get(cellKey(x, y, z));
          if (candidates == null) continue;
          for (Edge edge : candidates) {
            double along = point.minus(edge.start).dot(edge.direction);
            if (!nearby && (along < -.5 || along > edge.length + .5
                || Math.abs(edge.direction.dot(segment.direction)) < COS_MAX_ANGLE)) continue;
            double projected = Math.clamp(along, 0, edge.length);
            Vector center = edge.start.plus(edge.direction.times(projected));
            double separation = center.minus(point).squared();
            double alignedLimit = alignedLimit(segment.accuracy, edge.accuracy);
            if (!nearby && separation <= alignedLimit * alignedLimit) {
              var hit = new Hit(edge, center, projected, separation);
              if (candidatesOut != null) candidatesOut.put(edge, hit);
              if (aligned == null || separation < aligned.separation) aligned = hit;
            }
            if (nearby && separation <= nearbyLimit * nearbyLimit) {
              var candidate = new Hit(edge, center, projected, separation);
              // Precise, dense observations retain their tighter corridor even with repeat evidence.
              if (candidate.withinNearbyLimit(segment.accuracy)
                  || alignedLimit == CROSS_TRACK_METERS && edge.supports(candidate, point)) candidatesOut.put(edge, candidate);
            }
          }
        }
      }
    }
    return aligned;
  }

  private static double alignedLimit(int current, int historical) {
    // A narrower corridor requires good, sufficiently dense observations on both routes.
    if (current == UNKNOWN_ACCURACY || historical == UNKNOWN_ACCURACY) return CROSS_TRACK_METERS;
    return Math.clamp(1 + current + historical, 3, CROSS_TRACK_METERS);
  }

  private static long cell(double coordinate) { return (long) Math.floor(coordinate / CELL_METERS) + CELL_OFFSET; }

  private static long cellKey(long x, long y, long z) { return (x << 40) | (y << 20) | z; }

  private static final class Observation {
    private Vector mean;
    private int visits;

    void add(Vector shift) {
      visits++;
      mean = mean == null ? shift : mean.plus(shift.minus(mean).times(1.0 / visits));
    }
  }

  private record Hit(Edge edge, Vector center, double along, double separation) {
    boolean withinNearbyLimit(int currentAccuracy) {
      double limit = alignedLimit(currentAccuracy, edge.accuracy);
      if (limit == CROSS_TRACK_METERS) {
        limit = currentAccuracy == LOW_ACCURACY || edge.accuracy == LOW_ACCURACY
            ? LOW_ACCURACY_TRACK_METERS : NEAR_TRACK_METERS;
      }
      return separation <= limit * limit;
    }

    double advanceTo(Hit next, Vector direction, Vector nextDirection) {
      Vector delta = next.center.minus(center);
      if (delta.dot(direction) >= -1 && delta.dot(nextDirection) >= -1
          && delta.squared() <= MAX_PROJECTED_STEP_METERS * MAX_PROJECTED_STEP_METERS
          && (edge == next.edge || edge.overlaps(next.edge, center, next.center))) {
        return Math.sqrt(delta.squared());
      }
      if (edge == next.edge) return Double.NaN;
      // A rounded turn can project from one leg to the other in a single sample.
      // Follow the historical vertex in the observed direction even at a T junction.
      double step = turnAt(edge.start, next.edge.project(edge.start), next, direction, nextDirection);
      if (Double.isFinite(step)) return step;
      step = turnAt(edge.end, next.edge.project(edge.end), next, direction, nextDirection);
      if (Double.isFinite(step)) return step;
      step = turnAt(edge.project(next.edge.start), next.edge.start, next, direction, nextDirection);
      if (Double.isFinite(step)) return step;
      return turnAt(edge.project(next.edge.end), next.edge.end, next, direction, nextDirection);
    }

    private double turnAt(Vector from, Vector to, Hit next, Vector direction, Vector nextDirection) {
      if (from.minus(to).squared() > JOIN_METERS * JOIN_METERS) return Double.NaN;
      Vector into = from.minus(center);
      Vector out = next.center.minus(to);
      double limit = MAX_CORNER_LEG_METERS * MAX_CORNER_LEG_METERS;
      if (into.squared() > limit || out.squared() > limit
          || into.dot(direction) < -1 || out.dot(nextDirection) < -1) return Double.NaN;
      return Math.sqrt(into.squared()) + Math.sqrt(out.squared());
    }
  }

  private static final class Edge {
    private final Vector start;
    private final Vector end;
    private final Vector direction;
    private final double length;
    private final int accuracy;
    private Observation[] observations;

    Edge(Vector start, Vector end, int accuracy) {
      Vector delta = end.minus(start);
      this.start = start;
      this.end = end;
      this.length = Math.sqrt(delta.squared());
      this.direction = delta.times(1 / length);
      this.accuracy = accuracy;
    }

    Observation observation(double along, boolean create) {
      if (observations == null) {
        if (!create) return null;
        observations = new Observation[Math.max(1, (int) Math.ceil(length / OBSERVATION_INTERVAL_METERS))];
      }
      int bin = Math.min((int) (along / OBSERVATION_INTERVAL_METERS), observations.length - 1);
      if (observations[bin] == null && create) observations[bin] = new Observation();
      return observations[bin];
    }

    boolean supports(Hit hit, Vector point) {
      Observation observation = observation(hit.along, false);
      return observation != null && observation.visits >= 2
          && hit.center.plus(observation.mean).minus(point).squared() <= NEAR_TRACK_METERS * NEAR_TRACK_METERS;
    }

    boolean overlaps(Edge other, Vector entry, Vector exit) {
      double limit = CENTERLINE_ALIGNMENT_METERS * CENTERLINE_ALIGNMENT_METERS;
      return Math.abs(direction.dot(other.direction)) >= COS_MAX_ANGLE
          && other.project(entry).minus(entry).squared() <= limit
          && project(exit).minus(exit).squared() <= limit;
    }

    private Vector project(Vector point) {
      return start.plus(direction.times(Math.clamp(point.minus(start).dot(direction), 0, length)));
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
