package com.runrace.backend.event;

import java.util.List;
import java.util.UUID;

/** 운동 도메인 Spring 이벤트 모음. */
public final class WorkoutEvents {
  private WorkoutEvents() {}

  /** 실내러닝(러닝머신) 승인 요청 — 투표자들에게 푸시 발송용. */
  public record IndoorRunPendingApprovalEvent(
      long challengeWorkoutId,
      long challengeId,
      UUID submitterUserId,
      List<UUID> voterUserIds,
      String submitterNickname
  ) {}

  /**
   * 가져온 워치·헬스 기록 승인 요청 — 가져오기 요청 한 번에 레이스당 한 건만 발행한다.
   * 30일 백필처럼 여러 건을 한꺼번에 가져와도 투표자는 레이스마다 푸시를 한 번만 받는다.
   *
   * @param voterUserIds 그 레이스에서 이번에 만든 승인 대기들의 투표자 합집합
   * @param count 그 레이스에 이번에 만든 승인 대기 수(1 이상)
   */
  public record ImportApprovalsRequestedEvent(
      long challengeId,
      UUID submitterUserId,
      List<UUID> voterUserIds,
      String submitterNickname,
      int count
  ) {}

  /** 실내러닝 전원 승인 완료 — 제출자에게 푸시 발송용. */
  public record IndoorRunApprovedEvent(
      long challengeWorkoutId,
      UUID submitterUserId
  ) {}

  /**
   * 운동 저장 완료(실외 GPS·실내런 공통) — 라이벌 도발 푸시 발송용.
   * userId를 라이벌로 등록한 모든 사용자에게 AFTER_COMMIT으로 발송한다.
   * 같은 라이벌 알림은 리스너가 하루 1회로 제한한다.
   */
  public record WorkoutSavedEvent(UUID userId, String nickname, int distanceM, List<Long> gpsRaceIds) {
    /** 실내런은 기존대로 저장 시 참여 중인 레이스에 알린다. GPS는 실제 반영된 레이스만 넘긴다. */
    public WorkoutSavedEvent(UUID userId, String nickname, int distanceM) {
      this(userId, nickname, distanceM, null);
    }
  }

  /**
   * 운동 삭제 시 S3 이미지 정리용 이벤트.
   * AFTER_COMMIT 리스너에서 처리하여 트랜잭션 내 네트워크 I/O(커넥션 점유)를 방지한다.
   */
  public record WorkoutImageDeletedEvent(String imageUrl) {}

  /**
   * 활성 신발 누적 거리가 교체 목표에 도달 — 소유자에게 교체 권장 푸시 발송용.
   * 신발당 1회만 발송한다(system_push_history로 중복 차단).
   */
  public record ShoeReplacementDueEvent(UUID userId, long shoeId, String shoeName, long totalM) {}
}
