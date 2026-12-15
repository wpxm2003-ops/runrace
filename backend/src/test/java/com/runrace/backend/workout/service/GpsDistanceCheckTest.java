package com.runrace.backend.workout.service;

import static com.runrace.backend.workout.domain.GpsDistanceCheck.V1_AMBIGUOUS_GAP;
import static com.runrace.backend.workout.domain.GpsDistanceCheck.V1_AMBIGUOUS_PRECISION;
import static com.runrace.backend.workout.domain.GpsDistanceCheck.V1_MATCHED;
import static com.runrace.backend.workout.domain.GpsDistanceCheck.V1_MISMATCH;
import static org.junit.jupiter.api.Assertions.assertEquals;

import com.runrace.backend.workout.service.WorkoutService.PathPoint;
import java.util.ArrayList;
import java.util.BitSet;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class GpsDistanceCheckTest {
  private static final double DEGREES_PER_METER = 180 / (Math.PI * 6_371_000);

  @Test
  void reproducesHistoricalDoubleCountingAndRecognizesTrackerBreaks() {
    var unmarked = new ArrayList<PathPoint>();
    var marked = new ArrayList<PathPoint>();
    int north = 0;
    for (int i = 0; i < 117; i++) {
      boolean gap = i > 0 && i <= 90 && i % 10 == 0;
      if (i > 0) north += gap ? i == 90 ? 14 : 13 : 10;
      unmarked.add(point(north, i * 5_000L, false));
      marked.add(point(north, i * 5_000L, gap));
    }
    assertEquals(1188, projectedDistance(unmarked));
    assertEquals(1070, projectedDistance(marked));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(1070, unmarked));
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(1070, marked));
  }

  @Test
  void respectsExclusionsAndImplicitGapsWithoutInventingTimingRules() {
    var route = List.of(point(0, 0L, false), point(80, 30_000L, false),
        point(98, 31_000L, true), // Device blocked distance while still emitting positions.
        point(161, 31_000L, true), // Resume can keep the previous elapsed time.
        point(211, null, false),
        point(371, null, false), // An older sender left the spatial gap unmarked.
        point(421, 100_000L, false));
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(180, route));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(261, route));
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(0, route.subList(0, 1)));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(40, route.subList(0, 1)));
  }

  @Test
  void acceptsWholeMeterRoundingAndSixDecimalCoordinates() {
    var below = List.of(point(0, 0L, false), point(100.49, 20_000L, false));
    var above = List.of(point(0, 0L, false), point(100.51, 20_000L, false));
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(100, below));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(101, below));
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(101, above));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(100, above));
    assertEquals(V1_MATCHED,
        WorkoutInputValidation.checkGpsDistance(100, roundCoordinates(below)));
  }

  @Test
  void checksSubmittedEdgesAtTheInclusiveBoundary() {
    var route = List.of(point(0, 0L, false), point(120.03, 30_000L, false));
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(0, route));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(120, route));
    var atBoundary = List.of(point(0, 0L, false), point(120, 30_000L, false));
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(120, atBoundary));
    assertEquals(V1_MATCHED,
        WorkoutInputValidation.checkGpsDistance(120, roundCoordinates(route)));
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(0,
        List.of(route.getFirst(), point(120.03, 30_000L, true))));
  }

  @Test
  void requiresEvidenceForTheGapAndKeepsBothSidesWhenAWireRoundingFlipExplainsTheTotal() {
    var route = roundCoordinates(List.of(point(0, 0L, false), point(80, 20_000L, false),
        point(199.9, 50_000L, false), point(279.9, 70_000L, false)));
    var suspect = new BitSet();
    assertEquals(V1_AMBIGUOUS_GAP, WorkoutInputValidation.checkGpsDistance(160, route, suspect));
    assertEquals(List.of(2), suspect.stream().boxed().toList());
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(280, route));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(180, route));
  }

  @Test
  void checksLongRoutesAndDetectsDistanceMissingFromACompressedRoute() {
    var longRoute = IntStream.rangeClosed(0, 10_000)
        .mapToObj(i -> point(i * 4.2, i * 1_500L, false)).toList();
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(42_000, longRoute));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(41_999, longRoute));
    var rounded = roundCoordinates(longRoute);
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(42_000, rounded));
    assertEquals(V1_AMBIGUOUS_PRECISION, WorkoutInputValidation.checkGpsDistance(41_882, rounded));
    var thinned = IntStream.rangeClosed(0, 1_000)
        .mapToObj(i -> point(i * 42, i * 15_000L, false)).toList();
    assertEquals(V1_MATCHED, WorkoutInputValidation.checkGpsDistance(42_000, thinned));
    assertEquals(V1_MISMATCH, WorkoutInputValidation.checkGpsDistance(44_000, thinned));
  }

  private static PathPoint point(double northMeters, Long time, boolean gap) {
    return new PathPoint(northMeters * DEGREES_PER_METER, 0, time, null, gap ? true : null);
  }

  private static List<PathPoint> roundCoordinates(List<PathPoint> path) {
    return path.stream().map(p -> new PathPoint(WorkoutPathSupport.roundCoord(p.lat()),
        WorkoutPathSupport.roundCoord(p.lng()), p.t(), p.ele(), p.breakBefore())).toList();
  }

  private static long projectedDistance(List<PathPoint> path) {
    var mapper = new ObjectMapper();
    var coverage = new StreetCoverage();
    for (String line : ExplorationTrack.project(mapper, WorkoutPathSupport.toJson(mapper, path))) {
      coverage.add(line, null, null, null);
    }
    return Math.round(coverage.meters());
  }
}
