package com.runrace.backend.challenge.dto;

/** 레이스 상세 — 승인 대기 중인 실내러닝 목록 항목. */
public record PendingApprovalResponse(
    Long challengeWorkoutId,
    Long workoutId,
    String submitterNickname,
    int distanceM,
    int durationSec,
    Integer avgPaceSecPerKm,
    String imageUrl,
    /** 가져온 기록(IMPORTED)이면 null — avgPaceSecPerKm도 같다. */
    String startedAt,
    Boolean myVote,        // null=아직 미투표, true=승인, false=거부
    boolean canVote,       // 제출자는 false — 본인 기록에 승인/거부 불가
    int totalVoters,
    int approvedCount,
    /** INDOOR(러닝머신) 또는 IMPORTED(워치·헬스 앱에서 가져온 기록). */
    String workoutType,
    /** 가져온 기록을 만든 앱 패키지. 실내런이면 null. */
    String externalApp
) {}
