package com.runrace.backend.workout.service;

import java.time.Duration;
import java.time.OffsetDateTime;

/**
 * 가져올 운동이 이미 있는 기록과 같은 운동인지 판정하는 규칙(설계 health-sync-design.md 4.2).
 *
 * <p>지켜야 할 불변식은 하나다: <b>같은 물리적 운동을 두 번 세지 않는다.</b> 야외 러닝 한 번이
 * GPS 기록과 워치 기록으로 두 건 집계되면 누적 거리·레이스 순위를 믿을 수 없게 된다.
 *
 * <ul>
 *   <li>{@link Verdict#SAME_WORKOUT}: 시작·종료가 각각 ±{@link #TIME_TOLERANCE} 안이고 거리가 기존
 *       기록 대비 ±10% 안이다. 같은 운동을 다른 기기가 기록한 경우다.
 *   <li>{@link Verdict#TIME_OVERLAP}: 위 조건은 아니지만 두 운동 시간이 실제로 겹친다. 한 사람이 동시에
 *       두 번 뛸 수는 없으므로 이것도 자동 저장하지 않는다(예: GPS가 중간에 끊겨 짧게 남은 기록).
 *   <li>{@link Verdict#NONE}: 겹치지 않는다. 그대로 가져온다.
 * </ul>
 *
 * <p>경계값은 모두 포함이다(정확히 5분 차이, 정확히 10% 차이도 같은 운동). 시간 구간이 끝점에서만
 * 맞닿는 경우(앞 운동 종료 = 뒤 운동 시작)는 겹침이 아니다.
 */
public final class ImportDuplicateRules {
  /** 시작·종료 시각 허용 오차. 기기마다 시작 버튼을 누른 시각과 저장 방식이 달라 생기는 차이. */
  public static final Duration TIME_TOLERANCE = Duration.ofMinutes(5);

  /** 거리 허용 오차(분자/분모) — 기존 기록 거리의 10%. 정수 연산으로 경계를 정확히 다룬다. */
  private static final int DISTANCE_TOLERANCE_NUM = 1;
  private static final int DISTANCE_TOLERANCE_DEN = 10;

  public enum Verdict { NONE, SAME_WORKOUT, TIME_OVERLAP }

  private ImportDuplicateRules() {}

  public static Verdict judge(
      OffsetDateTime importStart, OffsetDateTime importEnd, int importDistanceM,
      OffsetDateTime existingStart, OffsetDateTime existingEnd, int existingDistanceM) {
    if (withinTolerance(importStart, existingStart)
        && withinTolerance(importEnd, existingEnd)
        && distanceClose(importDistanceM, existingDistanceM)) {
      return Verdict.SAME_WORKOUT;
    }
    if (importStart.isBefore(existingEnd) && importEnd.isAfter(existingStart)) {
      return Verdict.TIME_OVERLAP;
    }
    return Verdict.NONE;
  }

  static boolean withinTolerance(OffsetDateTime a, OffsetDateTime b) {
    return Duration.between(a, b).abs().compareTo(TIME_TOLERANCE) <= 0;
  }

  /** |가져올 거리 − 기존 거리| ≤ 기존 거리 × 10%. */
  static boolean distanceClose(int importDistanceM, int existingDistanceM) {
    long diff = Math.abs((long) importDistanceM - existingDistanceM);
    return diff * DISTANCE_TOLERANCE_DEN <= (long) existingDistanceM * DISTANCE_TOLERANCE_NUM;
  }
}
