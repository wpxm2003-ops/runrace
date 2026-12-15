package com.runrace.backend.workout.service;

import com.runrace.backend.workout.domain.RoutePoint;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.BitSet;
import java.util.List;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.ObjectMapper;

final class ExplorationTrack {
  private static final double EARTH = 6_371_000;
  private static final double PRECISION = 1_000_000;
  private static final double SIMPLIFY_METERS = 3;
  private static final int START_MOVEMENT_METERS = 12;
  private static final int SIMPLIFY_WINDOW = 256;
  private static final double MAX_PRECISE_FIX_SPACING_METERS = 8;
  static final int UNKNOWN_ACCURACY = 0;
  static final int LOW_ACCURACY = 9;
  private static final char ACCURACY_SEPARATOR = '!';
  private static final char LENGTH_SEPARATOR = ':';

  record Track(List<Point> points, String accuracy, String[] lengths) {
    int accuracyAt(int edge) {
      return accuracy.isEmpty() ? UNKNOWN_ACCURACY : accuracy.charAt(edge) - '0';
    }

    double lengthAt(int edge, double projectedLength) {
      return lengths.length == 0 ? projectedLength : Double.parseDouble(lengths[edge]);
    }
  }

  record Point(double lat, double lng) {
    Point interpolate(Point other, double fraction) {
      if (fraction == 0) return this;
      if (fraction == 1) return other;
      return new Point(lat + (other.lat - lat) * fraction,
          wrap(lng + wrap(other.lng - lng) * fraction));
    }

    Vector vector() {
      double phi = Math.toRadians(lat);
      double lambda = Math.toRadians(lng);
      double radius = EARTH * Math.cos(phi);
      return new Vector(radius * Math.cos(lambda), radius * Math.sin(lambda), EARTH * Math.sin(phi));
    }
  }

  record Vector(double x, double y, double z) {
    Vector plus(Vector b) { return new Vector(x + b.x, y + b.y, z + b.z); }
    Vector minus(Vector b) { return new Vector(x - b.x, y - b.y, z - b.z); }
    Vector times(double factor) { return new Vector(x * factor, y * factor, z * factor); }
    double dot(Vector b) { return x * b.x + y * b.y + z * b.z; }
    double squared() { return dot(this); }
  }

  static String[] project(ObjectMapper mapper, String json) {
    return project(mapper, json, new BitSet());
  }

  static String[] project(ObjectMapper mapper, String json, BitSet breaks) {
    var lines = new ArrayList<String>();
    var chain = new ArrayList<RoutePoint>();
    try (var parser = mapper.createParser(json)) {
      if (parser.nextToken() != JsonToken.START_ARRAY) return new String[0];
      RoutePoint previous = null;
      int index = 0;
      while (parser.nextToken() != JsonToken.END_ARRAY) {
        RoutePoint point = RoutePoint.read(parser, true);
        boolean uncertain = breaks.get(index++);
        if (point == null || previous == null || uncertain || !connected(previous, point)) {
          finish(chain, lines);
          chain.clear();
        }
        if (point != null) {
          RoutePoint last = chain.isEmpty() ? null : chain.getLast();
          if (last == null || last.lat() != point.lat() || last.lng() != point.lng()) chain.add(point);
          else if (accuracyRank(point) > accuracyRank(last)) chain.set(chain.size() - 1, point);
        }
        previous = point;
      }
    }
    finish(chain, lines);
    return lines.toArray(String[]::new);
  }

  private static boolean connected(RoutePoint a, RoutePoint b) {
    if (b.breakBefore()) return false;
    double meters = a.distanceTo(b);
    if (!RoutePoint.withinGap(meters)) return false;
    if (!Double.isFinite(a.time()) || !Double.isFinite(b.time())) return true;
    double elapsed = b.time() - a.time();
    return elapsed >= 0 && elapsed <= 60_000 && meters <= elapsed * .012;
  }

  private static void finish(List<RoutePoint> chain, List<String> lines) {
    if (chain.size() < 2) return;
    var points = chain.stream().map(p -> new Point(p.lat(), p.lng())).toList();
    var vectors = points.stream().map(Point::vector).toList();
    Vector first = vectors.getFirst();
    if (vectors.stream().noneMatch(p -> p.minus(first).squared() >= START_MOVEMENT_METERS * START_MOVEMENT_METERS)) return;
    var keep = simplify(vectors);
    String line = encode(keep.stream().mapToObj(points::get).toList());
    var accuracy = new StringBuilder();
    var lengths = new StringBuilder();
    boolean hasAccuracy = false;
    for (int start = 0, end = keep.nextSetBit(1); end >= 0; start = end, end = keep.nextSetBit(end + 1)) {
      int worst = accuracy(chain.get(start));
      boolean sparseOrUnknown = worst == UNKNOWN_ACCURACY;
      for (int i = start + 1; i <= end; i++) {
        int next = accuracy(chain.get(i));
        worst = Math.max(worst, next);
        sparseOrUnknown |= next == UNKNOWN_ACCURACY
            || vectors.get(i).minus(vectors.get(i - 1)).squared()
                > MAX_PRECISE_FIX_SPACING_METERS * MAX_PRECISE_FIX_SPACING_METERS;
      }
      int edgeAccuracy = worst != LOW_ACCURACY && sparseOrUnknown ? UNKNOWN_ACCURACY : worst;
      accuracy.append((char) ('0' + edgeAccuracy));
      hasAccuracy |= edgeAccuracy != UNKNOWN_ACCURACY;
      if (!lengths.isEmpty()) lengths.append(',');
      lengths.append(chain.get(start).distanceTo(chain.get(end)));
    }
    // Keep full-precision lengths for discovery credit and the existing geometry for GPS matching.
    if (hasAccuracy) line += ACCURACY_SEPARATOR + accuracy.toString();
    lines.add(line + LENGTH_SEPARATOR + lengths);
  }

  private static int accuracy(RoutePoint point) {
    double meters = point.accuracyMeters();
    if (meters > 8) return LOW_ACCURACY;
    return meters <= 3 ? (int) Math.ceil(meters) : UNKNOWN_ACCURACY;
  }

  private static int accuracyRank(RoutePoint point) {
    int tier = accuracy(point);
    return tier == UNKNOWN_ACCURACY ? LOW_ACCURACY - 1 : tier;
  }

  static String publicLine(String line) {
    line = matchingLine(line);
    int separator = line.indexOf(ACCURACY_SEPARATOR);
    return separator < 0 ? line : line.substring(0, separator);
  }

  static String matchingLine(String line) {
    int separator = line.indexOf(LENGTH_SEPARATOR);
    return separator < 0 ? line : line.substring(0, separator);
  }

  static Track decodeTrack(String line) {
    String matching = matchingLine(line);
    String[] lengths = matching.length() == line.length() ? new String[0]
        : line.substring(matching.length() + 1).split(",");
    int separator = matching.indexOf(ACCURACY_SEPARATOR);
    return separator < 0 ? new Track(decode(matching), "", lengths)
        : new Track(decode(matching.substring(0, separator)), matching.substring(separator + 1), lengths);
  }

  private record Range(int start, int end) {}

  private static BitSet simplify(List<Vector> vectors) {
    var keep = new BitSet(vectors.size());
    var ranges = new ArrayDeque<Range>();
    keep.set(0);
    // Bound the work even on long traces with repeated sharp turns.
    for (int start = 0; start < vectors.size() - 1; start += SIMPLIFY_WINDOW) {
      int end = Math.min(start + SIMPLIFY_WINDOW, vectors.size() - 1);
      keep.set(end);
      ranges.add(new Range(start, end));
    }
    while (!ranges.isEmpty()) {
      var range = ranges.removeLast();
      Vector start = vectors.get(range.start);
      Vector direction = vectors.get(range.end).minus(start);
      double lengthSquared = direction.squared();
      double furthest = SIMPLIFY_METERS * SIMPLIFY_METERS;
      int split = -1;
      for (int i = range.start + 1; i < range.end; i++) {
        Vector offset = vectors.get(i).minus(start);
        double along = lengthSquared == 0 ? 0 : Math.clamp(offset.dot(direction) / lengthSquared, 0, 1);
        double error = offset.minus(direction.times(along)).squared();
        if (error > furthest) {
          furthest = error;
          split = i;
        }
      }
      if (split >= 0) {
        keep.set(split);
        ranges.add(new Range(range.start, split));
        ranges.add(new Range(split, range.end));
      }
    }
    return keep;
  }

  static double wrap(double longitude) {
    return longitude >= 180 ? longitude - 360 : longitude < -180 ? longitude + 360 : longitude;
  }

  // Delta-encoded coordinates at 1e-6 degrees. The decoder unwraps each rendered line across the date line.
  static String encode(List<Point> points) {
    var line = new StringBuilder();
    int lat = 0;
    int lng = 0;
    for (Point point : points) {
      int nextLat = (int) Math.round(point.lat * PRECISION);
      int nextLng = (int) Math.round(point.lng * PRECISION);
      appendDelta(line, nextLat - lat);
      appendDelta(line, nextLng - lng);
      lat = nextLat;
      lng = nextLng;
    }
    return line.toString();
  }

  private static void appendDelta(StringBuilder line, int delta) {
    int zigzag = (delta << 1) ^ (delta >> 31);
    while (zigzag >= 32) {
      line.append((char) (((zigzag & 31) | 32) + 63));
      zigzag >>>= 5;
    }
    line.append((char) (zigzag + 63));
  }

  static List<Point> decode(String line) {
    var result = new ArrayList<Point>();
    int lat = 0;
    int lng = 0;
    int value = 0;
    int shift = 0;
    boolean latitude = true;
    for (int i = 0; i < line.length(); i++) {
      int next = line.charAt(i) - 63;
      value |= (next & 31) << shift;
      if (next >= 32) {
        shift += 5;
        continue;
      }
      int delta = (value >>> 1) ^ -(value & 1);
      if (latitude) lat += delta;
      else {
        lng += delta;
        result.add(new Point(lat / PRECISION, lng / PRECISION));
      }
      latitude = !latitude;
      value = 0;
      shift = 0;
    }
    return result;
  }
}
