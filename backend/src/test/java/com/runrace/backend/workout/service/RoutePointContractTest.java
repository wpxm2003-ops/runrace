package com.runrace.backend.workout.service;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.runrace.backend.workout.domain.RoutePoint;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

class RoutePointContractTest {
  @Test
  void matchesTheSharedCoordinateAndTimeCases() throws Exception {
    for (String fixture : Files.readAllLines(Path.of("../scripts/tests/fixtures/route-points.tsv")).stream().skip(1).toList()) {
      String[] fields = fixture.split("\t");
      assertEquals(Boolean.parseBoolean(fields[3]),
          RoutePoint.validCoordinates(Double.parseDouble(fields[0]), Double.parseDouble(fields[1])), fixture);
      assertEquals(Boolean.parseBoolean(fields[4]), RoutePoint.validTime(Double.parseDouble(fields[2])), fixture);
    }
  }
}
