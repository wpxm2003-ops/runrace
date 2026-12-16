package com.runrace.backend.workout.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.crew.domain.Crew;
import com.runrace.backend.crew.domain.CrewMember;
import com.runrace.backend.common.KstTime;
import com.runrace.backend.crew.repository.CrewMemberRepository;
import com.runrace.backend.goal.repository.WeeklyGoalRepository;
import com.runrace.backend.goal.service.WeeklyGoalService;
import com.runrace.backend.goal.service.WeeklyGoalService.WeeklyGoalReach;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.dto.Achievement;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

class AchievementServiceTest {

  private final WorkoutSessionRepository workoutRepo = mock(WorkoutSessionRepository.class);
  private final CrewMemberRepository crewRepo = mock(CrewMemberRepository.class);
  private final WeeklyGoalService weeklyGoalService = mock(WeeklyGoalService.class);
  private final WeeklyGoalRepository weeklyGoalRepo = mock(WeeklyGoalRepository.class);
  private final AchievementService service =
      new AchievementService(workoutRepo, crewRepo, weeklyGoalService, weeklyGoalRepo);
  private final UUID userId = UUID.randomUUID();

  private static WorkoutSession run(int distanceM) {
    return runAt(distanceM, OffsetDateTime.now());
  }

  private static WorkoutSession runAt(int distanceM, OffsetDateTime startedAt) {
    return WorkoutSession.builder()
        .id(1L)
        .distanceM(distanceM)
        .durationSec(1800)
        .startedAt(startedAt)
        // 실제 저장 경로(resolveStartedAtLocal)와 동일한 KST 폴백 벽시계
        .startedAtLocal(startedAt.atZoneSameInstant(KstTime.ZONE).toLocalDateTime())
        .endedAt(startedAt.plusMinutes(30))
        .build();
  }

  /** 집계 결과(총 횟수·총 거리) 스텁. */
  private void stubSummary(long runs, long totalDistanceM) {
    var agg = mock(WorkoutSessionRepository.WorkoutSummaryAggregate.class);
    when(agg.getWorkoutCount()).thenReturn(runs);
    when(agg.getTotalDistanceM()).thenReturn(totalDistanceM);
    when(workoutRepo.aggregateForUser(userId)).thenReturn(agg);
  }

  /** 가장 최근 운동일까지의 연속일 스텁. */
  private static WeeklyGoalRepository.LatestStreak streak(int days) {
    return new WeeklyGoalRepository.LatestStreak() {
      @Override public LocalDate getLastDate() { return LocalDate.now(KstTime.ZONE); }
      @Override public int getStreak() { return days; }
    };
  }

  private static List<String> codes(List<Achievement> list) {
    return list.stream().map(Achievement::code).toList();
  }

  @BeforeEach void 기본_스텁() {
    // 기본값: 기록 아님, 연속일 없음, 크루 미소속.
    when(workoutRepo.countRunsAtLeastDistanceSince(any(), any(), anyInt(), any())).thenReturn(5L);
    when(workoutRepo.countByUserIdAndStartedAtLocalGreaterThanEqual(any(), any())).thenReturn(1L);
    when(weeklyGoalRepo.findLatestStreak(any())).thenReturn(streak(1));
    when(crewRepo.findByUserId(any())).thenReturn(Optional.empty());
  }

  @Nested class 기본_동작 {

    @Test void 너무_짧은_러닝은_성과를_계산하지_않는다() {
      assertTrue(service.evaluate(userId, run(200)).isEmpty());
    }

    @Test void 첫_러닝은_FIRST_RUN만_노출() {
      stubSummary(1, 5_000);
      when(workoutRepo.findFirstQualifyingGpsId(userId)).thenReturn(Optional.of(1L));
      assertEquals(List.of("FIRST_RUN"), codes(service.evaluate(userId, run(5_000))));
    }

    @Test void 짧은_이전_기록이_있어도_300미터부터_첫_GPS_성과를_받는다() {
      stubSummary(3, 599);
      when(workoutRepo.findFirstQualifyingGpsId(userId)).thenReturn(Optional.of(1L));
      assertEquals(List.of(), codes(service.evaluate(userId, run(299))));
      assertEquals(List.of("FIRST_RUN"), codes(service.evaluate(userId, run(300))));
    }

    @Test void 의미있는_성과가_없으면_빈_목록을_반환한다() {
      stubSummary(20, 150_000);
      assertTrue(service.evaluate(userId, run(5_000)).isEmpty());
    }

    @Test void 최대_3개까지만_노출() {
      // 역대 최장 + 연속 7일 + 누적 100km 돌파 → 최대 3개로 잘림
      stubSummary(30, 100_000);
      when(workoutRepo.countRunsAtLeastDistanceSince(any(), any(), anyInt(), any())).thenReturn(0L);
      when(weeklyGoalRepo.findLatestStreak(userId)).thenReturn(streak(7));
      when(workoutRepo.countByUserIdAndStartedAtLocalGreaterThanEqual(any(), any())).thenReturn(1L, 3L);

      assertEquals(3, service.evaluate(userId, run(10_000)).size());
    }
  }

  @Nested class 거리_기록 {

    @Test void 더_긴_러닝이_없으면_역대_최장() {
      stubSummary(10, 50_000);
      when(workoutRepo.countRunsAtLeastDistanceSince(any(), any(), anyInt(), any())).thenReturn(0L);

      assertTrue(codes(service.evaluate(userId, run(12_000))).contains("ALL_TIME_DISTANCE"));
    }

    @Test void 역대는_아니지만_올해_최장이면_YEAR_DISTANCE() {
      stubSummary(10, 50_000);
      // 역대(EPOCH 기준)만 더 긴 기록 존재, 그 외 기간은 없음
      when(workoutRepo.countRunsAtLeastDistanceSince(any(), any(), anyInt(), any())).thenReturn(0L);
      when(workoutRepo.countRunsAtLeastDistanceSince(
          eq(userId), any(), anyInt(),
          eq(java.time.LocalDateTime.of(1970, 1, 1, 0, 0))))
          .thenReturn(2L);

      var result = codes(service.evaluate(userId, run(12_000)));
      assertTrue(result.contains("YEAR_DISTANCE"));
      assertFalse(result.contains("ALL_TIME_DISTANCE"));
    }

    @Test void 짧은_거리는_최장거리_성과를_만들지_않는다() {
      stubSummary(10, 50_000);
      when(workoutRepo.countRunsAtLeastDistanceSince(any(), any(), anyInt(), any())).thenReturn(0L);

      var result = codes(service.evaluate(userId, run(800)));
      assertFalse(result.contains("ALL_TIME_DISTANCE"));
    }
  }

  @Nested class 연속일 {

    @Test void 마일스톤_도달시_STREAK() {
      stubSummary(10, 50_000);
      when(weeklyGoalRepo.findLatestStreak(userId)).thenReturn(streak(7));

      assertTrue(codes(service.evaluate(userId, run(5_000))).contains("STREAK"));
    }

    @Test void 마일스톤이_아닌_연속일은_노출하지_않는다() {
      stubSummary(10, 50_000);
      when(weeklyGoalRepo.findLatestStreak(userId)).thenReturn(streak(5));

      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("STREAK"));
    }

    @Test void 같은_날_두번째_러닝은_연속일_성과를_재발화하지_않는다() {
      stubSummary(10, 50_000);
      when(workoutRepo.countByUserIdAndStartedAtLocalGreaterThanEqual(any(), any())).thenReturn(2L);
      when(weeklyGoalRepo.findLatestStreak(userId)).thenReturn(streak(7));

      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("STREAK"));
    }
  }

  /**
   * "오늘·이번 주"는 사용자 시간대로 정한다 — 운동 날짜(started_at_local)가 기기 벽시계라서다.
   * 크루 월간 경계만 공동 마감이라 KST를 유지한다.
   */
  @Nested class 사용자_시간대 {
    private static final java.time.ZoneId LA = java.time.ZoneId.of("America/Los_Angeles");

    private WorkoutSession runAtLocal(int distanceM, java.time.LocalDateTime local) {
      OffsetDateTime startedAt = local.atZone(LA).toOffsetDateTime();
      return WorkoutSession.builder()
          .id(1L)
          .distanceM(distanceM)
          .durationSec(1800)
          .startedAt(startedAt)
          .startedAtLocal(local)
          .endedAt(startedAt.plusMinutes(30))
          .build();
    }

    @BeforeEach void LA_사용자() {
      when(weeklyGoalRepo.findUserTimeZone(userId)).thenReturn(Optional.of("America/Los_Angeles"));
    }

    @Test void 해외_사용자도_자기_오늘_뛴_운동이면_연속일_성과를_받는다() {
      // LA 12/9(수) 08:00에 뛰고 09:00에 저장 — 그 순간 KST는 이미 12/10 02:00이다.
      java.time.LocalDateTime local = java.time.LocalDateTime.of(2026, 12, 9, 8, 0);
      java.time.Instant now = local.plusHours(1).atZone(LA).toInstant();
      stubSummary(10, 50_000);
      when(weeklyGoalRepo.findLatestStreak(userId)).thenReturn(streak(7));

      WorkoutSession run = runAtLocal(5_000, local);
      var result = codes(service.evaluate(userId, run, AchievementService.Added.of(run), now));

      assertTrue(result.contains("STREAK"));
      // "오늘 첫 운동" 판정도 사용자의 오늘 0시(기기 벽시계)부터 센다.
      verify(workoutRepo).countByUserIdAndStartedAtLocalGreaterThanEqual(
          userId, java.time.LocalDateTime.of(2026, 12, 9, 0, 0));
    }

    @Test void 이번_주_최장은_사용자_시간대의_주로_판정한다() {
      // LA 12/13(일) 19:00 운동, 20:00 저장 — KST로는 이미 12/14(월)이라 KST 주로 보면 지난주 운동이 된다.
      java.time.LocalDateTime local = java.time.LocalDateTime.of(2026, 12, 13, 19, 0);
      java.time.Instant now = local.plusHours(1).atZone(LA).toInstant();
      stubSummary(10, 50_000);
      // 역대·올해·최근 30일에는 더 긴 기록이 있고, 이번 주(12/7 월요일부터)에는 없다.
      when(workoutRepo.countRunsAtLeastDistanceSince(
          eq(userId), any(), anyInt(), eq(java.time.LocalDateTime.of(2026, 12, 7, 0, 0))))
          .thenReturn(0L);

      WorkoutSession run = runAtLocal(5_000, local);
      var result = codes(service.evaluate(userId, run, AchievementService.Added.of(run), now));

      assertTrue(result.contains("WEEK_DISTANCE"));
    }

    @Test void 크루_월간_경계는_KST를_유지한다() {
      // LA는 아직 11/30이지만 KST는 12/1 — 크루 월간 보드는 KST 12월로 센다.
      java.time.LocalDateTime local = java.time.LocalDateTime.of(2026, 11, 30, 19, 0);
      java.time.Instant now = local.plusHours(1).atZone(LA).toInstant();
      stubSummary(20, 200_000);
      Crew crew = mock(Crew.class);
      when(crew.getId()).thenReturn(10L);
      CrewMember member = mock(CrewMember.class);
      when(member.getCrew()).thenReturn(crew);
      when(crewRepo.findByUserId(userId)).thenReturn(Optional.of(member));

      WorkoutSession run = runAtLocal(5_000, local);
      service.evaluate(userId, run, AchievementService.Added.of(run), now);

      OffsetDateTime kstDecember = java.time.LocalDate.of(2026, 12, 1)
          .atStartOfDay(KstTime.ZONE).toOffsetDateTime();
      verify(crewRepo).sumMemberDistanceSince(eq(10L), org.mockito.ArgumentMatchers.argThat(
          t -> t.isEqual(kstDecember)));
    }
  }

  @Nested class 누적_마일스톤 {

    @Test void 소급_실내런도_누적_성과에는_포함하지만_현재기간_성과는_제외() {
      stubSummary(50, 101_000);
      OffsetDateTime lastYear = OffsetDateTime.now().minusYears(1);
      when(workoutRepo.countRunsAtLeastDistanceSince(any(), any(), anyInt(), any()))
          .thenReturn(1L, 0L, 0L, 0L);
      when(workoutRepo.countByUserIdAndStartedAtLocalGreaterThanEqual(any(), any()))
          .thenReturn(1L);
      when(weeklyGoalRepo.findLatestStreak(userId)).thenReturn(streak(7));

      var result = codes(service.evaluate(userId, runAt(5_000, lastYear)));

      assertTrue(result.contains("TOTAL_DISTANCE"));
      assertTrue(result.contains("TOTAL_RUNS"));
      assertFalse(result.contains("STREAK"));
      assertFalse(result.contains("WEEK_COUNT"));
      assertFalse(result.contains("FIRST_RUN_OF_WEEK"));
      assertFalse(result.contains("YEAR_DISTANCE"));
      assertFalse(result.contains("MONTH30_DISTANCE"));
      assertFalse(result.contains("WEEK_DISTANCE"));
    }

    @Test void 이번_운동으로_100km를_넘으면_TOTAL_DISTANCE() {
      stubSummary(30, 101_000); // 직전 96km → 101km
      assertTrue(codes(service.evaluate(userId, run(5_000))).contains("TOTAL_DISTANCE"));
    }

    @Test void 이미_넘긴_마일스톤은_다시_발화하지_않는다() {
      stubSummary(30, 150_000); // 직전 145km — 100km는 이전에 이미 통과
      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("TOTAL_DISTANCE"));
    }

    @Test void 통산_횟수_마일스톤이면_TOTAL_RUNS() {
      stubSummary(50, 300_000);
      assertTrue(codes(service.evaluate(userId, run(5_000))).contains("TOTAL_RUNS"));
    }
  }

  /**
   * 가져오기는 여러 운동을 저장한 뒤 가장 최근 운동으로 한 번만 판정한다. 누적 마일스톤은 묶음 전체의
   * 순증가분으로 봐야 묶음 중간 운동이 넘긴 100km·10회가 영영 사라지지 않는다.
   */
  @Nested class 가져오기_묶음 {

    private Long valueOf(List<Achievement> list, String code) {
      return list.stream().filter(a -> a.code().equals(code)).findFirst()
          .map(Achievement::value).orElse(null);
    }

    @Test void 묶음_중간에_100km를_넘겨도_TOTAL_DISTANCE() {
      // 92km → (9km, 3km 두 건 가져옴) → 104km. 마지막 운동만 보면 직전이 101km라 놓친다.
      stubSummary(30, 104_000);
      var result = service.evaluate(userId, run(3_000), new AchievementService.Added(12_000, 2));
      assertEquals(100L, valueOf(result, "TOTAL_DISTANCE"));
    }

    @Test void 묶음이_10회를_건너뛰어도_TOTAL_RUNS() {
      // 9회 → 3건 가져옴 → 12회. 정확히 10회인 순간의 판정이 없다.
      stubSummary(12, 80_000);
      var result = service.evaluate(userId, run(5_000), new AchievementService.Added(15_000, 3));
      assertEquals(10L, valueOf(result, "TOTAL_RUNS"));
    }

    @Test void 한_번에_여러_마일스톤을_넘으면_가장_높은_하나만() {
      // 70km·5회 → 30일치 백필 → 320km·55회
      stubSummary(55, 320_000);
      var result = service.evaluate(userId, run(5_000), new AchievementService.Added(250_000, 50));
      assertEquals(300L, valueOf(result, "TOTAL_DISTANCE"));
      assertEquals(50L, valueOf(result, "TOTAL_RUNS"));
    }

    @Test void 바꾸기로_지운_기록은_빼고_봐서_이미_넘은_마일스톤을_다시_띄우지_않는다() {
      // 100.5km(10km GPS 포함)에서 그 10km를 가져온 10.2km로 바꿨다 → 100.7km. 순증가는 0.2km·0회.
      stubSummary(30, 100_700);
      var result = service.evaluate(userId, run(10_200), new AchievementService.Added(200, 0));
      assertFalse(codes(result).contains("TOTAL_DISTANCE"));
      assertFalse(codes(result).contains("TOTAL_RUNS"));
    }

    @Test void 기준_운동이_짧아도_묶음이_의미_있으면_판정한다() {
      stubSummary(30, 101_000);
      var result = service.evaluate(userId, run(200), new AchievementService.Added(12_000, 3));
      assertEquals(100L, valueOf(result, "TOTAL_DISTANCE"));
    }

    @Test void 단건_저장은_그_운동_하나만큼_더한_것으로_본다() {
      // 기존 판정과 같다 — 직전 96km에서 5km로 101km.
      stubSummary(30, 101_000);
      assertEquals(100L, valueOf(service.evaluate(userId, run(5_000)), "TOTAL_DISTANCE"));
    }
  }

  @Nested class 크루 {

    private void stubCrew(BigDecimal monthGoalKm, int memberCount,
        List<CrewMemberRepository.MemberDistanceAgg> rows) {
      Crew crew = mock(Crew.class);
      when(crew.getId()).thenReturn(10L);
      when(crew.getMonthGoalKm()).thenReturn(monthGoalKm);
      CrewMember member = mock(CrewMember.class);
      when(member.getCrew()).thenReturn(crew);
      when(crewRepo.findByUserId(userId)).thenReturn(Optional.of(member));
      when(crewRepo.countByCrewId(10L)).thenReturn(memberCount);
      when(crewRepo.sumMemberDistanceSince(eq(10L), any())).thenReturn(rows);
    }

    private CrewMemberRepository.MemberDistanceAgg agg(UUID id, long distanceM) {
      var row = mock(CrewMemberRepository.MemberDistanceAgg.class);
      when(row.getUserId()).thenReturn(id);
      when(row.getDistanceM()).thenReturn(distanceM);
      return row;
    }

    @Test void 이번_운동으로_월목표를_달성하면_CREW_GOAL_REACHED() {
      stubSummary(20, 200_000);
      // 목표 50km, 이번 달 누적 52km(직전 47km) → 이번 운동으로 100% 돌파
      stubCrew(BigDecimal.valueOf(50), 5, List.of(agg(userId, 52_000)));

      assertTrue(codes(service.evaluate(userId, run(5_000))).contains("CREW_GOAL_REACHED"));
    }

    @Test void 이미_달성한_목표는_재발화하지_않는다() {
      stubSummary(20, 200_000);
      // 직전에 이미 80km로 목표 초과 상태
      stubCrew(BigDecimal.valueOf(50), 5, List.of(agg(userId, 85_000)));

      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("CREW_GOAL_REACHED"));
    }

    @Test void 이번_운동으로_크루_순위가_오르면_CREW_RANK() {
      stubSummary(20, 200_000);
      UUID other1 = UUID.randomUUID();
      UUID other2 = UUID.randomUUID();
      stubCrew(null, 5, List.of(agg(userId, 50_000), agg(other1, 48_000), agg(other2, 10_000)));

      var result = service.evaluate(userId, run(5_000));
      var rank = result.stream().filter(a -> a.code().equals("CREW_RANK")).findFirst();
      assertTrue(rank.isPresent());
      assertEquals(1L, rank.get().value());
      assertEquals(5L, rank.get().value2());
    }

    @Test void 이미_같은_순위면_CREW_RANK를_반복하지_않는다() {
      stubSummary(20, 200_000);
      UUID other1 = UUID.randomUUID();
      UUID other2 = UUID.randomUUID();
      stubCrew(null, 5, List.of(agg(userId, 50_000), agg(other1, 30_000), agg(other2, 10_000)));

      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("CREW_RANK"));
    }

    @Test void 동거리_동점자는_같은_순위다() {
      stubSummary(20, 200_000);
      UUID other = UUID.randomUUID();
      // 동거리 1위가 리스트에서 내 앞에 있어도, 정렬 순서가 아니라
      // "나보다 엄격히 많이 뛴 사람 수 + 1"로 계산해 공동 1위여야 한다.
      stubCrew(null, 5, List.of(agg(other, 50_000), agg(userId, 50_000)));

      var rank = service.evaluate(userId, run(5_000)).stream()
          .filter(a -> a.code().equals("CREW_RANK")).findFirst();
      assertTrue(rank.isPresent());
      assertEquals(1L, rank.get().value());
    }

    @Test void 하위권이면_순위_성과를_만들지_않는다_패배감_방지() {
      stubSummary(20, 200_000);
      UUID o1 = UUID.randomUUID();
      UUID o2 = UUID.randomUUID();
      UUID o3 = UUID.randomUUID();
      stubCrew(null, 5, List.of(
          agg(o1, 90_000), agg(o2, 80_000), agg(o3, 70_000), agg(userId, 5_000)));

      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("CREW_RANK"));
    }

    @Test void 인원이_너무_적은_크루는_순위_성과를_만들지_않는다() {
      stubSummary(20, 200_000);
      stubCrew(null, 2, List.of(agg(userId, 50_000)));

      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("CREW_RANK"));
    }

    @Test void 크루_미소속이면_크루_성과가_없다() {
      stubSummary(20, 200_000);
      var result = codes(service.evaluate(userId, run(5_000)));
      assertFalse(result.contains("CREW_RANK"));
      assertFalse(result.contains("CREW_GOAL_REACHED"));
    }
  }

  @Nested class 주간_목표 {
    private final LocalDate weekStart = LocalDate.of(2026, 11, 23);
    private final Achievement reached = Achievement.of("WEEKLY_GOAL_REACHED", 15_000, 0);

    private void stubReached() {
      when(weeklyGoalService.reachedBy(eq(userId), any(), any(LocalDate.class)))
          .thenReturn(Optional.of(new WeeklyGoalReach(weekStart, reached)));
    }

    @Test void 이번_운동으로_처음_채우면_선점하고_노출한다() {
      stubSummary(20, 200_000);
      stubReached();
      when(weeklyGoalService.claim(userId, weekStart)).thenReturn(true);

      var result = service.evaluate(userId, run(5_000));

      assertTrue(result.contains(reached));
      verify(weeklyGoalService).claim(userId, weekStart);
    }

    @Test void 같은_주에_이미_선점됐으면_노출하지_않는다() {
      stubSummary(20, 200_000);
      stubReached();
      when(weeklyGoalService.claim(userId, weekStart)).thenReturn(false);

      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("WEEKLY_GOAL_REACHED"));
    }

    @Test void 달성이_아니면_선점을_시도하지_않는다() {
      stubSummary(20, 200_000);

      assertFalse(codes(service.evaluate(userId, run(5_000))).contains("WEEKLY_GOAL_REACHED"));
      verify(weeklyGoalService, never()).claim(any(), any());
    }

    @Test void 강한_성과가_많아도_최대_3개_안에_든다() {
      // 역대 최장(90) + 크루 월목표 달성(88) + 연속 7일(80) + 누적 100km(75)와 겹쳐도 잘리지 않는다.
      stubSummary(30, 101_000);
      when(workoutRepo.countRunsAtLeastDistanceSince(any(), any(), anyInt(), any())).thenReturn(0L);
      when(weeklyGoalRepo.findLatestStreak(userId)).thenReturn(streak(7));
      Crew crew = mock(Crew.class);
      when(crew.getId()).thenReturn(10L);
      when(crew.getMonthGoalKm()).thenReturn(BigDecimal.valueOf(50));
      CrewMember member = mock(CrewMember.class);
      when(member.getCrew()).thenReturn(crew);
      when(crewRepo.findByUserId(userId)).thenReturn(Optional.of(member));
      when(crewRepo.countByCrewId(10L)).thenReturn(2);
      var row = mock(CrewMemberRepository.MemberDistanceAgg.class);
      when(row.getUserId()).thenReturn(userId);
      when(row.getDistanceM()).thenReturn(52_000L);
      when(crewRepo.sumMemberDistanceSince(eq(10L), any())).thenReturn(List.of(row));
      stubReached();
      when(weeklyGoalService.claim(userId, weekStart)).thenReturn(true);

      var result = codes(service.evaluate(userId, run(10_000)));

      assertEquals(3, result.size());
      assertTrue(result.contains("WEEKLY_GOAL_REACHED"));
    }

    @Test void 첫_러닝이어도_주간_목표_달성은_함께_노출한다() {
      stubSummary(1, 5_000);
      when(workoutRepo.findFirstQualifyingGpsId(userId)).thenReturn(Optional.of(1L));
      stubReached();
      when(weeklyGoalService.claim(userId, weekStart)).thenReturn(true);

      assertEquals(
          List.of("FIRST_RUN", "WEEKLY_GOAL_REACHED"),
          codes(service.evaluate(userId, run(5_000))));
    }

    @Test void 너무_짧은_러닝은_주간_목표도_판정하지_않는다() {
      assertTrue(service.evaluate(userId, run(200)).isEmpty());
      verify(weeklyGoalService, never()).reachedBy(any(), any(), any(LocalDate.class));
    }
  }
}
