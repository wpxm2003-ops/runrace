package com.runrace.backend.workout.domain;

/** Server-side consistency result for a newly submitted direct GPS recording. */
public enum GpsDistanceCheck {
  V1_MATCHED,
  V1_MISMATCH,
  V1_AMBIGUOUS_GAP,
  V1_AMBIGUOUS_PRECISION
}
