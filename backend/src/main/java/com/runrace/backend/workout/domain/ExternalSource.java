package com.runrace.backend.workout.domain;

/** 외부에서 가져온 운동 기록의 출처 허브. 앱에서 직접 기록한 운동은 출처가 없다(null). */
public enum ExternalSource {
  /** Android Health Connect. */
  HEALTH_CONNECT
}
