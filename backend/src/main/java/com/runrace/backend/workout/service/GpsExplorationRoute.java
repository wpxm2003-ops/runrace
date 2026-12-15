package com.runrace.backend.workout.service;

import com.runrace.backend.workout.domain.GpsDistanceCheck;
import java.util.BitSet;
import java.util.List;
import tools.jackson.databind.ObjectMapper;

record GpsExplorationRoute(String json, BitSet breaks, Status status) {
  enum Status { PARTIAL, EXCLUDED }

  static GpsExplorationRoute read(ObjectMapper mapper, String json, String check, int distance) {
    if (check == null || GpsDistanceCheck.V1_MATCHED.name().equals(check)) {
      return new GpsExplorationRoute(json, new BitSet(), null);
    }
    if (json != null && GpsDistanceCheck.V1_AMBIGUOUS_GAP.name().equals(check)) {
      List<WorkoutService.PathPoint> path = mapper.readValue(json, mapper.getTypeFactory()
          .constructCollectionType(List.class, WorkoutService.PathPoint.class));
      if (!path.isEmpty()) {
        var breaks = new BitSet();
        var result = WorkoutInputValidation.checkGpsDistance(distance, path, breaks);
        if (result == GpsDistanceCheck.V1_MATCHED) return new GpsExplorationRoute(json, new BitSet(), null);
        if (result == GpsDistanceCheck.V1_AMBIGUOUS_GAP) return new GpsExplorationRoute(json, breaks, Status.PARTIAL);
      }
    }
    return new GpsExplorationRoute(null, new BitSet(), Status.EXCLUDED);
  }
}
