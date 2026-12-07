package com.runrace.backend.challenge.dto;

import java.util.List;

/** 레이스 상세 — 거부된 실내러닝 목록 항목. */
public record RejectedApprovalResponse(
    Long challengeWorkoutId,
    Long workoutId,
    String submitterNickname,
    int distanceM,
    /** 가져온 기록(IMPORTED)이면 null — startedAt도 같다. */
    Integer durationSec,
    String imageUrl,
    String startedAt,
    List<String> rejectorNicknames,
    /** INDOOR(러닝머신) 또는 IMPORTED(워치·헬스 앱에서 가져온 기록). */
    String workoutType,
    /** 가져온 기록을 만든 앱 패키지. 실내런이면 null. */
    String externalApp
) {}
