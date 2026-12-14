package com.runrace.backend.returnrun;

import com.runrace.backend.workout.domain.RoutePoint;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.ObjectMapper;

final class GhostRoute {
  private static final ObjectMapper JSON = new ObjectMapper();

  static boolean playable(String path, int durationSec) {
    try (var parser = JSON.createParser(path)) {
      if (parser.nextToken() != JsonToken.START_ARRAY) return false;
      RoutePoint previous = null;
      int timed = 0;
      int untimed = 0;
      boolean moves = false;
      while (parser.nextToken() != JsonToken.END_ARRAY) {
        RoutePoint point = RoutePoint.read(parser, true);
        if (point == null) return false;
        if (Double.isNaN(point.time())) untimed++;
        else {
          timed++;
          if (point.time() > durationSec * 1000L + 999 || previous != null && point.time() < previous.time()) return false;
        }
        if (previous != null && !point.breakBefore()) {
          double meters = previous.distanceTo(point);
          double elapsed = point.time() - previous.time();
          if (meters > 0 && meters <= RoutePoint.GAP_METERS
              && (Double.isNaN(elapsed) || elapsed > 0)) moves = true;
        }
        previous = point;
      }
      return durationSec > 0 && moves && (timed == 0 || untimed == 0);
    }
  }
}
