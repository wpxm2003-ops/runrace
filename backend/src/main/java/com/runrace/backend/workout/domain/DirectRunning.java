package com.runrace.backend.workout.domain;

public final class DirectRunning {
  private DirectRunning() {}

  public static final int MIN_MEANINGFUL_DISTANCE_M = 300;

  // Queries that use this predicate alias workout_session as w.
  public static final String QUALIFYING_SQL =
      "w.workout_type = 'GPS' and w.duration_sec > 0 and w.distance_m >= " + MIN_MEANINGFUL_DISTANCE_M + "\n";

  public static boolean isQualifyingGps(WorkoutSession workout) {
    return workout.getWorkoutType() == WorkoutType.GPS && workout.getDurationSec() > 0
        && workout.getDistanceM() >= MIN_MEANINGFUL_DISTANCE_M;
  }
}
