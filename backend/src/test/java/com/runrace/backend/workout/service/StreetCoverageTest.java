package com.runrace.backend.workout.service;

import static com.runrace.backend.workout.domain.RoutePoint.distance;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.workout.service.ExplorationTrack.Point;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class StreetCoverageTest {
  private static final double METERS_PER_DEGREE = 111_194.93;
  private final ObjectMapper mapper = new ObjectMapper();

  @Test
  void keepsAShortConnectorBetweenTwoSeparateKnownStreets() {
    var coverage = new StreetCoverage();
    classify(coverage, path(p(0, 0), p(100, 0)));
    classify(coverage, path(p(0, 12), p(100, 12)));
    var connector = classify(coverage, path(p(0, 0), p(50, 0), p(50, 12), p(100, 12)));
    assertEquals(1, connector.size());
    assertEquals(12, length(connector), .2);
  }

  @Test
  void repeatedAndReversedPathsWithGpsDriftShareTheSameDistance() {
    var coverage = new StreetCoverage();
    var first = classify(coverage, path(p(0, 0), p(100, 0), p(0, 0), p(100, 0)));
    assertEquals(100, coverage.meters(), .2);
    assertEquals(100, length(first), .2);
    var repeat = classify(coverage, path(p(100, 5), p(75, 4), p(50, 6), p(25, 3), p(0, 5)));
    assertTrue(repeat.isEmpty());
    assertEquals(100, coverage.meters(), .2);
  }

  @Test
  void measuresOnlyTheUncoveredPortionOfAnOverlappingPath() {
    var coverage = new StreetCoverage();
    classify(coverage, path(p(0, 0), p(20, 0), p(50, 0), p(100, 0)));
    var extension = classify(coverage, path(p(60, 2), p(110, 2), p(160, 2)));
    assertEquals(60, length(extension), 2.2);
    assertEquals(coverage.meters() - 100, length(extension), .3);
    assertEquals(160, coverage.meters(), 2.2);
  }

  @Test
  void perpendicularCrossingsAndParallelStreetsBeyondToleranceStayDistinct() {
    var coverage = new StreetCoverage();
    assertEquals(100, length(classify(coverage, path(p(0, 0), p(100, 0)))), .2);
    assertEquals(80, length(classify(coverage, path(p(50, -40), p(50, 40)))), .2);
    assertEquals(100, length(classify(coverage, path(p(0, 12), p(100, 12)))), .2);
    assertEquals(280, coverage.meters(), .3);
  }

  @Test
  void usesPriorWorkoutsToRecoverAnAnchoredDriftWithoutMovingTheCreditedStreet() {
    var coverage = new StreetCoverage();
    classify(coverage, spacedPath(p(0, 0), p(300, 0)));
    // Two traversals in the same workout count as one local observation.
    classify(coverage, spacedPath(p(300, 6), p(0, 6), p(300, 6)));
    var drift = spacedPath(p(0, 0), p(100, 0), p(125, 12), p(145, 12), p(170, 0), p(300, 0));

    var single = new StreetCoverage();
    classify(single, spacedPath(p(0, 0), p(300, 0)));
    classify(single, spacedPath(p(300, 6), p(0, 6), p(300, 6)));
    assertTrue(length(classify(single, drift)) > 30);

    assertTrue(classify(coverage, spacedPath(p(0, 6), p(300, 6))).isEmpty());
    assertTrue(classify(coverage, drift).isEmpty());
    assertTrue(classify(coverage, drift).isEmpty());
    assertEquals(300, coverage.meters(), .2);
    // Recovered drift cannot itself extend the tolerance or cover a separate route.
    assertEquals(300, length(classify(coverage, spacedPath(p(0, 12), p(300, 12)))), .2);
  }

  @Test
  void followsARoundedCornerForwardAndReverseWithoutBridgingAMissingHistoricalSegment() {
    var coverage = new StreetCoverage();
    classify(coverage, spacedPath(p(0, 0), p(200, 0), p(200, 150)));
    assertTrue(classify(coverage, spacedPath(p(0, 0), p(188, 0), p(200, 12), p(200, 150))).isEmpty());
    assertTrue(classify(coverage, spacedPath(p(200, 150), p(200, 12), p(188, 0), p(0, 0))).isEmpty());
    assertEquals(350, coverage.meters(), .2);

    var broken = new StreetCoverage();
    classify(broken, mapper.writeValueAsString(List.of(
        timed(p(0, 0), 0, false), timed(p(96, 0), 20_000, false),
        timed(p(104, 0), 25_000, true), timed(p(200, 0), 45_000, false))));
    double gap = length(classify(broken, path(p(0, 0), p(100, 0), p(200, 0))));
    assertTrue(gap >= 3 && gap <= 12, "The gap remains new within the 4 m sample resolution");
  }

  @Test
  void keepsAnOutAndBackSideStreetWhenTheOldCenterlineMakesNoProgress() {
    var coverage = new StreetCoverage();
    classify(coverage, path(p(0, 0), p(100, 0)));
    // An out-and-back side street reverses direction while the old centerline makes no progress.
    var sideStreet = classify(coverage, path(p(0, 0), p(50, 0), p(50, 8), p(50, 0), p(100, 0)));
    assertEquals(8, length(sideStreet), .2);
  }

  @Test
  void rejectsStationaryClustersFastSpikesAndPausedOrMissingLinks() {
    var coverage = new StreetCoverage();
    assertTrue(classify(coverage, path(p(0, 0), p(4, 5), p(1, 6), p(-4, 3), p(0, 0))).isEmpty());
    List<Map<String, Object>> interrupted = List.of(
        timed(p(0, 0), 0, false), timed(p(40, 0), 10_000, false),
        timed(p(80, 0), 11_000, false), timed(p(220, 0), 21_000, false),
        timed(p(240, 0), 30_000, true), timed(p(280, 0), 40_000, false),
        timed(p(310, 0), 150_000, false));
    var lines = classify(coverage, mapper.writeValueAsString(interrupted));
    assertEquals(2, lines.size());
    assertEquals(80, length(lines), .25);
  }

  private List<String> classify(StreetCoverage coverage, String json) {
    var discovered = new StreetCoverage.Lines();
    for (String line : ExplorationTrack.project(mapper, json)) {
      coverage.add(line, null, null, discovered);
    }
    coverage.finishWorkout();
    return discovered.encoded();
  }

  private static double length(List<String> encoded) {
    double length = 0;
    for (String line : encoded) {
      List<Point> points = ExplorationTrack.decode(line);
      for (int i = 1; i < points.size(); i++) {
        Point a = points.get(i - 1);
        Point b = points.get(i);
        length += distance(a.lat(), a.lng(), b.lat(), b.lng());
      }
    }
    return length;
  }

  private String path(Point... points) {
    return mapper.writeValueAsString(List.of(points));
  }

  private String spacedPath(Point... knots) {
    var points = new ArrayList<Point>();
    points.add(knots[0]);
    for (int i = 1; i < knots.length; i++) {
      Point a = knots[i - 1];
      Point b = knots[i];
      int steps = (int) Math.ceil(distance(a.lat(), a.lng(), b.lat(), b.lng()) / 8);
      for (int step = 1; step <= steps; step++) points.add(a.interpolate(b, (double) step / steps));
    }
    return mapper.writeValueAsString(points);
  }

  private static Point p(double east, double north) {
    return new Point(north / METERS_PER_DEGREE, east / METERS_PER_DEGREE);
  }

  private static Map<String, Object> timed(Point point, int time, boolean gap) {
    return Map.of("lat", point.lat(), "lng", point.lng(), "t", time, "breakBefore", gap);
  }
}
