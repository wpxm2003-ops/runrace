package com.runrace.backend.challenge.domain;

import com.runrace.backend.common.ApiException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * 페이서 봇 — 레이스에 붙는 가상 참가자의 규칙. 부작용 없는 순수 계산만 둔다.
 *
 * <p><b>왜 사용자·참가자 행이 아닌가</b>: 참가자 수·완주·우승자·최종 순위·라이벌 전적·추월/마일스톤
 * 푸시·경품·운영 지표가 전부 challenge_member/users 행을 센다. 봇을 행으로 넣으면 그 경로마다
 * 제외 조건을 달아야 하고 하나만 빠져도 봇이 실제 사용자처럼 잡힌다. 레이스 행의 페이스 값 하나로
 * 두고 진행 거리는 읽을 때 계산하면 기존 집계는 봇의 존재를 모른 채 그대로다.
 *
 * <p><b>진행 방식</b>: 레이스는 기간 안에 목표 거리를 먼저 채우는 누적 경주라, 시작 시각부터 쉬지
 * 않고 달리는 봇은 몇 시간짜리 레이스가 아니면 이길 수 없다. 그래서 페이서는 "하루 30분을 정해진
 * 페이스로 달리는 러너"로 둔다.
 * <ul>
 *   <li>기간을 시작 시각부터 24시간 단위 칸으로 나눈다(마지막 칸은 짧을 수 있다).
 *   <li>칸마다 하루치 거리(30분 ÷ 페이스)를 그 칸 안에 고르게 쌓는다. 특정 시각에 몰아 달리면
 *       시간대마다 유불리가 갈리므로 하루 전체에 펴 둔다.
 *   <li>목표에 닿으면 거기서 멈춘다(완주). 기간이 짧거나 목표가 크면 완주하지 못하고 끝난다.
 * </ul>
 * 예: 7:30/km 페이서는 하루 4km — 주말(2일) 10km 레이스는 8km, 7일 30km 레이스는 28km로
 * 끝나 완주하지 못한다. 6:30/km(하루 약 4.6km)는 7일 30km를 마지막 날 완주한다. 페이스가
 * 빠를수록 하루에 더 멀리 간다.
 */
public final class Pacer {
  /** 레이스를 만들 때 고를 수 있는 페이스(초/km): 5:30, 6:30, 7:30. */
  public static final List<Integer> PACE_OPTIONS = List.of(330, 390, 450);
  /** 공개 온램프 레이스(스케줄러 자동 생성)에 기본으로 붙는 페이서 — 가장 느린 7:30/km. */
  public static final int DEFAULT_PACE_SEC = 450;
  /** 페이서가 하루에 달리는 시간(초). */
  public static final int DAILY_RUN_SEC = 30 * 60;

  private static final long DAY_MS = Duration.ofDays(1).toMillis();

  private Pacer() {}

  /**
   * 요청값 검증. null·0이면 페이서 없음(null), 고를 수 있는 값이면 그대로, 그 외는 400.
   * 수정 요청의 "그대로 둠(null)"과 "끔(0)" 구분은 호출부가 한다.
   */
  public static Integer requireValidOrNone(Integer paceSec) {
    if (paceSec == null || paceSec == 0) return null;
    if (!PACE_OPTIONS.contains(paceSec)) {
      throw ApiException.badRequest("invalid_pacer_pace");
    }
    return paceSec;
  }

  /** 하루치 거리(km) = 하루 달리는 시간 ÷ 페이스. */
  static double dailyKm(int paceSec) {
    return (double) DAILY_RUN_SEC / paceSec;
  }

  /**
   * 레이스의 시각 {@code at} 기준 페이서 상태.
   *
   * @param endAt 레이스 종료 시각. null이면 끝없는 레이스로 보고 24시간 칸을 계속 이어 붙인다.
   */
  public static Snapshot snapshot(
      OffsetDateTime startAt, OffsetDateTime endAt, BigDecimal goalKm, int paceSec,
      OffsetDateTime at) {
    double goal = goalKm == null ? 0 : goalKm.doubleValue();
    OffsetDateTime finishedAt = finishAt(startAt, endAt, goal, paceSec);
    if (finishedAt != null && !at.isBefore(finishedAt)) {
      return new Snapshot(goalKm.setScale(3, RoundingMode.HALF_UP), finishedAt);
    }
    double km = Math.min(goal, kmAt(startAt, endAt, paceSec, at));
    // 내림 — 반올림하면 완주 직전 값이 목표와 같게 보인다.
    return new Snapshot(BigDecimal.valueOf(Math.max(0, km)).setScale(3, RoundingMode.DOWN), null);
  }

  /** 시각 {@code at}까지 쌓인 거리(km, 목표 상한 미적용). */
  static double kmAt(OffsetDateTime startAt, OffsetDateTime endAt, int paceSec, OffsetDateTime at) {
    long windowMs = endAt == null ? Long.MAX_VALUE : millisBetween(startAt, endAt);
    long t = Math.min(millisBetween(startAt, at), windowMs);
    if (t <= 0) return 0;
    long fullSlots = t / DAY_MS;
    long intoSlot = t - fullSlots * DAY_MS;
    double fraction = 0;
    if (intoSlot > 0) {
      long slotLen = Math.min(DAY_MS, windowMs - fullSlots * DAY_MS);
      fraction = (double) intoSlot / slotLen;
    }
    return dailyKm(paceSec) * (fullSlots + fraction);
  }

  /** 목표에 닿는 시각. 기간 안에 못 채우면(또는 목표가 없으면) null. */
  static OffsetDateTime finishAt(
      OffsetDateTime startAt, OffsetDateTime endAt, double goalKm, int paceSec) {
    if (goalKm <= 0) return null;
    double slotsNeeded = goalKm / dailyKm(paceSec);
    // 목표가 칸 경계에 딱 맞으면 다음 칸 시작이 아니라 그 칸 끝에서 완주한 것으로 본다.
    long slotIndex = (long) Math.ceil(slotsNeeded) - 1;
    double fraction = slotsNeeded - slotIndex;
    long slotStartMs = slotIndex * DAY_MS;
    long slotLen = DAY_MS;
    if (endAt != null) {
      long windowMs = millisBetween(startAt, endAt);
      if (slotStartMs >= windowMs) return null;
      slotLen = Math.min(DAY_MS, windowMs - slotStartMs);
    }
    long offsetMs = slotStartMs + (long) Math.ceil(fraction * slotLen);
    return startAt.plusNanos(offsetMs * 1_000_000L);
  }

  /**
   * 화면에 보여줄 페이서 상태를 어느 시각 기준으로 계산할지.
   * <ul>
   *   <li>기간이 지났으면 종료 시각 — 끝난 뒤에도 봇이 계속 달려 보이면 안 된다.
   *   <li>기간 전에 끝났으면(전원 완주로 조기 종료) 마지막 완주 시각 — 종료 시각이 따로 저장되지
   *       않아 그 순간을 이것으로 대신한다. 완주 기록이 없으면 지금.
   *   <li>진행 중이면 지금.
   * </ul>
   */
  public static OffsetDateTime evaluationTime(
      Challenge challenge, OffsetDateTime lastFinishedAt, OffsetDateTime now) {
    OffsetDateTime endAt = challenge.getEndAt();
    if (endAt != null && now.isAfter(endAt)) return endAt;
    if (challenge.isEnded() && lastFinishedAt != null && lastFinishedAt.isBefore(now)) {
      return lastFinishedAt;
    }
    return now;
  }

  private static long millisBetween(OffsetDateTime from, OffsetDateTime to) {
    return Duration.between(from, to).toMillis();
  }

  /**
   * @param km 누적 거리(km, 목표 상한)
   * @param finishedAt 완주 시각. 그 시각에 아직 완주 전이면 null
   */
  public record Snapshot(BigDecimal km, OffsetDateTime finishedAt) {
    public boolean finished() {
      return finishedAt != null;
    }
  }
}
