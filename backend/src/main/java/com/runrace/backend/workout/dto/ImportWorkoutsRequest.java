package com.runrace.backend.workout.dto;

import java.util.List;
import tools.jackson.databind.JsonNode;

/**
 * 외부 건강 허브(Health Connect)에서 읽은 러닝을 가져오는 요청. 소량(새 운동 몇 건)과
 * 백필(최근 30일)을 같은 엔드포인트로 처리한다. 한 번에 {@code WorkoutImportService#MAX_ITEMS}건까지.
 */
public record ImportWorkoutsRequest(List<Item> items, boolean includeMissingRoutes) {
  public ImportWorkoutsRequest(List<Item> items) {
    this(items, false);
  }

  /**
   * 가져올 운동 한 건.
   *
   * @param externalId Health Connect 기록 ID(metadata.id)
   * @param externalApp 기록을 만든 앱 패키지(metadata.dataOrigin.packageName)
   * @param startedAt 시작 시각(ISO-8601, 오프셋 포함)
   * @param startedAtLocal 시작 시각의 기기 벽시계(타임존 없음). 없으면 서버가 KST로 계산
   * @param endedAt 종료 시각(ISO-8601, 오프셋 포함)
   * @param durationSec 운동 시간(초, 일시정지 제외)
   * @param distanceM 거리(m)
   * @param calories 소모 칼로리. 없으면 거리로 추정
   * @param replaceWorkoutIds 충돌 해결로 "가져온 기록으로 바꾸기"를 고른 경우, 대체할 기존 기록 ID들.
   *     직전 응답의 {@code conflicts[].conflictWith}와 정확히 같아야 한다(그 사이 상황이 바뀌었으면
   *     다시 충돌로 돌려준다)
   */
  public record Item(
      String externalId,
      String externalApp,
      String startedAt,
      String startedAtLocal,
      String endedAt,
      Integer durationSec,
      Integer distanceM,
      Integer calories,
      List<Long> replaceWorkoutIds,
      JsonNode path) {
    public Item(String externalId, String externalApp, String startedAt, String startedAtLocal,
                String endedAt, Integer durationSec, Integer distanceM, Integer calories,
                List<Long> replaceWorkoutIds) {
      this(externalId, externalApp, startedAt, startedAtLocal, endedAt, durationSec, distanceM,
          calories, replaceWorkoutIds, null);
    }
  }
}
