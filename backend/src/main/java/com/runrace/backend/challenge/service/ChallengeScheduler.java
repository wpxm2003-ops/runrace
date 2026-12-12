package com.runrace.backend.challenge.service;

import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.common.KstTime;
import com.runrace.backend.observability.service.ErrorLogService;
import com.runrace.backend.observability.service.SchedulerGuard;
import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAdjusters;
import java.util.Locale;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 시간 기반 레이스 상태 전환 배치.
 * 아무도 조회하지 않아도 종료가 확정되도록, 시작됐지만 아직 종료 안 된 레이스를 주기적으로 처리한다.
 * - 페이서 없이 방장 혼자(참여자 1명) → 삭제 (페이서가 붙었으면 1명이어도 진행)
 * - 기간(endAt) 만료 → 상태 ENDED + 우승자 확정
 *
 * <p>단일 인스턴스 전제(분산 락 없음). 여러 대로 확장 시 ShedLock 등 도입 필요.
 */
@Component
@RequiredArgsConstructor
public class ChallengeScheduler {
  private static final Logger log = LoggerFactory.getLogger(ChallengeScheduler.class);
  static final long LIFECYCLE_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

  private static final ZoneId KST = KstTime.ZONE;
  /** 온램프 레이스 정원 — 상한과 동일하게 넉넉히(초과 시 validateRoomInput이 400을 던져 자동 보충이 실패한다). */
  private static final int OPEN_RACE_MAX_MEMBERS = ChallengeService.MAX_MEMBERS_LIMIT;
  /** 주말(2일) 목표. */
  private static final BigDecimal WEEKEND_GOAL_KM = BigDecimal.valueOf(10);
  /** 평일(5일) 목표 — 기간이 길어 주말보다 높게. */
  private static final BigDecimal WEEKDAY_GOAL_KM = BigDecimal.valueOf(30);

  /**
   * 온램프 레이스의 방장이 될 운영자 계정.
   * 임시로 코드에 고정한다 — 운영자가 바뀌거나 기능을 접으면 이 상수만 지우면 된다.
   */
  private static final UUID AUTO_RACE_CREATOR_USER_ID =
      UUID.fromString("662963bb-41f8-4180-92de-ecf02a8b3ba7");

  private final ChallengeRepository challengeRepository;
  private final ChallengeService challengeService;
  private final ChallengeLifecycleService challengeLifecycleService;
  private final ErrorLogService errorLogService;

  /** 10분마다 실행. 종료 전환은 급하지 않아 여유 주기로 충분하다. */
  @Scheduled(fixedDelay = LIFECYCLE_SWEEP_INTERVAL_MS)
  public void sweepRaceLifecycle() {
    OffsetDateTime now = OffsetDateTime.now();
    // 레이스별 독립 트랜잭션 — 한 건이 실패해도 나머지는 정상 처리되도록 격리한다.
    for (Long challengeId : challengeRepository.findStartedNotEndedIds(now)) {
      SchedulerGuard.runIsolated(log, errorLogService, "scheduler",
          "레이스 생명주기 처리 실패 (challengeId=" + challengeId + ")", "challengeId=" + challengeId,
          () -> challengeLifecycleService.processRaceLifecycle(challengeId, now));
    }
  }

  /**
   * 공개 레이스 자동 보충 — 신규 유저의 온램프.
   *
   * <p>시작한 레이스에는 참가할 수 없으므로(joinRoom의 ensureNotStarted), "진행 중"인 레이스만 있으면
   * 신규 가입자는 참가할 게 없다. 그래서 <b>모집 중(미시작) 공개 레이스가 0개일 때만</b> 다음 회차를 연다.
   *
   * <p>회차는 요일로 엇갈린다 — 평일에는 이번 주말(토~일) 레이스를, 주말에는 다음 평일(월~금) 레이스를
   * 만들어, 언제 가입해도 모집 중인 레이스가 최소 하나 존재하게 한다.
   *
   * <p>권역({@link OnrampRegion})마다 따로 연다 — 한국(한국어 제목·KST 기간)과 글로벌(영어 제목·전 세계
   * 어느 시간대에서도 현지 주말/평일 전체를 덮는 기간). 모집 중 여부도 레이스 언어별로 본다(해외 사용자가 만든
   * 공개 레이스가 한국 온램프를 막지 않게, 반대도).
   *
   * <p>온램프 레이스에는 기본 페이서가 붙어 있어, 아무도 참가하지 않아도 시작 시점에 지워지지 않고
   * 기간이 끝나면 확정된다(ChallengeLifecycleService.deleteIfSolo). 새 회차 생성은 "모집 중" 레이스가
   * 없는지만 보므로 영향이 없다 — 다음 실행이 새 회차를 연다.
   *
   * <p>매시 정각에 돈다 — 회차는 정각(한국 0시, 글로벌은 UTC+14 0시 = 19:00 KST)에 시작하므로 시작과 거의
   * 동시에 다음 회차가 열린다. 하루 1회였을 때는 회차 시작부터 다음 실행까지 참가할 레이스가 없었다
   * (한국 4시간, 글로벌 9시간). 모집 중인 레이스가 있으면 언어당 존재 확인 쿼리 한 번으로 끝난다.
   */
  @Scheduled(cron = "0 0 * * * *", zone = "Asia/Seoul")
  public void ensureOpenPublicRace() {
    for (OnrampRegion region : OnrampRegion.values()) {
      // 권역별 독립 — 한쪽 생성이 실패해도 다른 쪽은 연다.
      SchedulerGuard.runIsolated(log, errorLogService, "scheduler",
          "공개 레이스 자동 보충 실패 (" + region + ")", "ensureOpenPublicRace:" + region,
          () -> ensureOpenPublicRace(region, OffsetDateTime.now()));
    }
  }

  private void ensureOpenPublicRace(OnrampRegion region, OffsetDateTime now) {
    // 이 언어로 모집 중인 공개 레이스가 있으면 유지
    if (challengeRepository.existsOpenPublicRace(now, region.langCd)) return;

    // "오늘"은 시작 시각을 재는 시간대 기준 — 시작일이 항상 그 시간대의 내일 이후라 과거 시작이 되지 않는다.
    OnrampWindow w = nextOnrampWindow(now.atZoneSameInstant(region.startZone).toLocalDate(), region);
    OffsetDateTime startAt = w.startDay().atStartOfDay(region.startZone).toOffsetDateTime();
    OffsetDateTime endAt = w.endDay().atTime(23, 59, 59).atZone(region.endZone).toOffsetDateTime();

    challengeService.createOfficialRace(
        AUTO_RACE_CREATOR_USER_ID, w.title(), w.goalKm(), OPEN_RACE_MAX_MEMBERS, startAt, endAt,
        region.langCd);
    log.info("공개 온램프 레이스 생성 [{}] — {} ({} ~ {})", region, w.title(), startAt, endAt);
  }

  /**
   * 온램프 권역 — 레이스 언어와 기간을 재는 시간대.
   * 글로벌은 시작을 가장 이른 시간대(UTC+14)의 0시, 끝을 가장 늦은 시간대(UTC−12)의 23:59:59로 잡아
   * 어느 나라 사용자든 현지 토·일(또는 월~금) 전체가 기간 안에 들어온다.
   */
  enum OnrampRegion {
    KOREA("ko", KST, KST),
    GLOBAL("en", ZoneOffset.ofHours(14), ZoneOffset.ofHours(-12));

    final String langCd;
    final ZoneId startZone;
    final ZoneId endZone;

    OnrampRegion(String langCd, ZoneId startZone, ZoneId endZone) {
      this.langCd = langCd;
      this.startZone = startZone;
      this.endZone = endZone;
    }
  }

  /** 다음 온램프 회차(시작일·종료일·라벨·목표·제목). */
  record OnrampWindow(
      LocalDate startDay, LocalDate endDay, String label, BigDecimal goalKm, String title) {}

  /** "Dec 12–13", 달이 바뀌면 "Nov 30–Dec 4". */
  private static String dateRange(LocalDate from, LocalDate to) {
    DateTimeFormatter monthDay = DateTimeFormatter.ofPattern("MMM d", Locale.ENGLISH);
    String end = from.getMonth() == to.getMonth()
        ? String.valueOf(to.getDayOfMonth())
        : to.format(monthDay);
    return from.format(monthDay) + "–" + end;
  }

  /** 한국 권역의 다음 회차. */
  static OnrampWindow nextOnrampWindow(LocalDate today) {
    return nextOnrampWindow(today, OnrampRegion.KOREA);
  }

  /**
   * 오늘 요일로 다음 회차를 정한다 — 평일이면 이번 주말(토~일), 주말이면 다음 평일(월~금).
   * 두 회차가 엇갈려 돌아 언제나 "모집 중"인 레이스가 하나 존재하게 된다.
   * 시작일은 항상 오늘보다 미래라 RaceRules의 "과거 시작 금지"를 만족한다.
   * 시각 의존을 없애 테스트 가능하도록 순수 계산으로 분리했다.
   */
  static OnrampWindow nextOnrampWindow(LocalDate today, OnrampRegion region) {
    DayOfWeek dow = today.getDayOfWeek();
    boolean isWeekendToday = dow == DayOfWeek.SATURDAY || dow == DayOfWeek.SUNDAY;

    LocalDate startDay = isWeekendToday
        ? today.with(TemporalAdjusters.next(DayOfWeek.MONDAY))
        : today.with(TemporalAdjusters.nextOrSame(DayOfWeek.SATURDAY));
    LocalDate endDay = isWeekendToday ? startDay.plusDays(4) : startDay.plusDays(1);

    String label;
    String title;
    if (region == OnrampRegion.KOREA) {
      label = isWeekendToday ? "평일" : "주말";
      // 날짜만 있으면 무슨 날인지 모호해 "start"를 붙여 시작일임을 드러낸다.
      title = String.format(
          "%s 아무나 레이스 %d/%d start!!", label, startDay.getMonthValue(), startDay.getDayOfMonth());
    } else {
      label = isWeekendToday ? "Weekday" : "Weekend";
      // 시작 시각이 시간대마다 달라(UTC+14 0시 = LA 전날 아침) "언제 시작"보다 "어느 날들의 레이스"를 적는다 —
      // 어느 시간대든 현지 그 날짜들 전체가 기간 안에 든다. 월/일 순서가 나라마다 달라 영어 월 이름을 쓴다.
      title = String.format(Locale.ROOT, "%s Open Race · %s", label, dateRange(startDay, endDay));
    }

    return new OnrampWindow(
        startDay,
        endDay,
        label,
        isWeekendToday ? WEEKDAY_GOAL_KM : WEEKEND_GOAL_KM,
        title);
  }
}
