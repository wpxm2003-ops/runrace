package com.runrace.backend.challenge.dto;

import java.math.BigDecimal;

/**
 * 레이스 상세의 페이서 봇 한 줄. 사람 참가자(members)와 섞지 않고 따로 내려 화면이 봇임을
 * 분명히 표시하게 한다. 사용자 id·닉네임이 없다 — 봇은 사용자가 아니다.
 *
 * @param paceSecPerKm 페이스(초/km)
 * @param dailyRunMinutes 하루에 달리는 시간(분) — "하루 30분" 안내 문구용
 * @param totalKm 지금까지 쌓인 거리(목표 상한)
 * @param finishedAt 완주 시각(ISO). 아직 완주 전이면 null
 */
public record PacerRow(
    int paceSecPerKm,
    int dailyRunMinutes,
    BigDecimal totalKm,
    BigDecimal progressPercent,
    boolean finished,
    String finishedAt) {}
