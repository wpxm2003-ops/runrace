package com.runrace.backend.workout.domain;

import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;

/** Stored route coordinates and optional elapsed time, break marker and horizontal accuracy. */
public record RoutePoint(double lat, double lng, double time, boolean breakBefore, double accuracyMeters) {
  public static final int GAP_METERS = 120;

  public static boolean withinGap(double meters) {
    return meters <= GAP_METERS + 1e-9; // Floating-point error at an exact 120 m edge.
  }

  public RoutePoint(double lat, double lng, double time, boolean breakBefore) {
    this(lat, lng, time, breakBefore, Double.NaN);
  }

  public static boolean validCoordinates(double lat, double lng) {
    return Double.isFinite(lat) && Double.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  }

  public static boolean validTime(double time) {
    return time >= 0 && time <= 9_007_199_254_740_991d && time == Math.rint(time);
  }

  public static double distance(double lat1, double lng1, double lat2, double lng2) {
    double lat = Math.sin(Math.toRadians(lat2 - lat1) / 2);
    double lng = Math.sin(Math.toRadians(lng2 - lng1) / 2);
    double h = lat * lat + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * lng * lng;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
  }

  public double distanceTo(RoutePoint next) {
    return distance(lat, lng, next.lat, next.lng);
  }

  /** A missing time is NaN. A malformed time is rejected in strict mode. */
  public static RoutePoint read(JsonParser parser, boolean strict) {
    if (parser.currentToken() != JsonToken.START_OBJECT) {
      parser.skipChildren();
      return null;
    }
    double lat = Double.NaN;
    double lng = Double.NaN;
    double time = Double.NaN;
    double accuracy = Double.NaN;
    boolean gap = false;
    boolean invalid = false;
    while (parser.nextToken() == JsonToken.PROPERTY_NAME) {
      String field = parser.currentName();
      JsonToken value = parser.nextToken();
      switch (field) {
        case "lat" -> { if (value.isNumeric()) lat = parser.getDoubleValue(); }
        case "lng" -> { if (value.isNumeric()) lng = parser.getDoubleValue(); }
        case "accuracy", "accuracyM" -> {
          if (value.isNumeric()) {
            double meters = parser.getDoubleValue();
            if (Double.isFinite(meters) && meters > 0) accuracy = Math.max(Double.isNaN(accuracy) ? 0 : accuracy, meters);
          }
        }
        case "t" -> {
          if (value == JsonToken.VALUE_NUMBER_INT) time = parser.getDoubleValue();
          if (value != JsonToken.VALUE_NULL && !validTime(time)) invalid = true;
        }
        case "breakBefore" -> {
          gap = value == JsonToken.VALUE_TRUE;
          if (!gap && value != JsonToken.VALUE_FALSE && value != JsonToken.VALUE_NULL) invalid = true;
        }
        default -> { }
      }
      parser.skipChildren();
    }
    if (!validCoordinates(lat, lng) || strict && invalid) return null;
    return new RoutePoint(lat, lng, validTime(time) ? time : Double.NaN, gap, accuracy);
  }
}
