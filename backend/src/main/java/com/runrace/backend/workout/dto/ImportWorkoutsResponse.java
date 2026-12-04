package com.runrace.backend.workout.dto;

import java.util.List;

/**
 * 가져오기 결과 — 요청한 모든 항목이 셋 중 하나로 분류된다.
 *
 * @param imported 새로 저장한 기록(미리보기에서는 "가져올 수 있음"이라 recordId가 null)
 * @param skipped 저장하지 않은 항목과 이유(DUPLICATE_EXTERNAL: 이미 가져옴, INVALID_*: 값이 잘못됨,
 *     TOO_OLD: 가져올 수 있는 기간이 지남)
 * @param conflicts 이미 있는 기록과 같은 운동으로 보여 사용자 선택이 필요한 항목
 * @param achievements 이번 가져오기로 생긴 성과(미리보기·저장 없음이면 빈 목록)
 */
public record ImportWorkoutsResponse(
    List<Imported> imported,
    List<Skipped> skipped,
    List<Conflict> conflicts,
    List<Achievement> achievements) {

  public record Imported(String externalApp, String externalId, Long recordId) {}

  public record Skipped(String externalApp, String externalId, String reason) {}

  /**
   * @param reason SAME_WORKOUT(시간·거리가 거의 같음) 또는 TIME_OVERLAP(시간만 겹침)
   * @param conflictWith 겹치는 기존 기록들
   */
  public record Conflict(
      String externalApp, String externalId, String reason, List<ConflictWith> conflictWith) {}

  /** 충돌 상대 — 사용자가 어느 기록과 겹치는지 보고 고를 수 있게 요약을 함께 준다. */
  public record ConflictWith(
      Long recordId,
      String workoutType,
      String startedAt,
      String endedAt,
      int distanceM) {}
}
