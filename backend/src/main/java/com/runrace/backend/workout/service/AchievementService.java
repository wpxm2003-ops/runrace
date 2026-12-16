package com.runrace.backend.workout.service;

import static com.runrace.backend.workout.domain.DirectRunning.MIN_MEANINGFUL_DISTANCE_M;

import com.runrace.backend.activity.domain.UserTimeZones;
import com.runrace.backend.crew.domain.Crew;
import com.runrace.backend.crew.domain.CrewMember;
import com.runrace.backend.crew.repository.CrewMemberRepository;
import com.runrace.backend.crew.service.CrewRules;
import com.runrace.backend.goal.domain.WeekWindow;
import com.runrace.backend.goal.repository.WeeklyGoalRepository;
import com.runrace.backend.goal.service.WeeklyGoalService;
import com.runrace.backend.goal.service.WeeklyGoalService.WeeklyGoalReach;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.DirectRunning;
import com.runrace.backend.workout.domain.WorkoutType;
import com.runrace.backend.workout.dto.Achievement;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 운동 저장 직후 "오늘의 성과"를 규칙 기반으로 계산한다(AI 없음).
 * 강한 성과부터 찾아 내려가되, <b>내세울 것이 없으면 빈 목록을 반환한다</b> —
 * 매번 뭐라도 띄우려고 억지 폴백을 두면 성과 자체가 값싸져서, 의미 있는 것만 남긴다.
 * 패배·후퇴 프레이밍은 절대 만들지 않는다(못 이긴 항목은 그냥 제외).
 * 결과는 강도(tier) 내림차순 상위 {@link #MAX_ACHIEVEMENTS}개. 문구 로컬라이즈는 프론트가 한다.
 */
@Service
@RequiredArgsConstructor
public class AchievementService {

  private static final int MAX_ACHIEVEMENTS = 3;
  /** 이 거리 미만(미스탭·초단거리)은 성과를 계산하지 않는다. */
  /** 거리 기록(역대/올해/…) 성과의 최소 거리 — 초단거리가 "최장"으로 뜨는 것 방지. */
  private static final int MIN_RECORD_DISTANCE_M = 1_000;

  /** "역대" 판정용 하한 — started_at_local(기기 벽시계)과 비교하므로 로컬 타입. */
  private static final LocalDateTime EPOCH_LOCAL = LocalDateTime.of(1970, 1, 1, 0, 0);

  private static final long[] STREAK_MILESTONES = {3, 7, 14, 30, 50, 100, 200, 365};
  private static final long[] RUN_COUNT_MILESTONES = {10, 50, 100, 200, 500, 1000};
  private static final long[] DISTANCE_MILESTONES_KM = {100, 300, 500, 1000, 2000, 3000, 5000};
  private static final long[] CREW_GOAL_BANDS = {50, 80};
  /**
   * 개인 주간 목표 달성. 이보다 위는 FIRST_RUN·ALL_TIME_DISTANCE(서로 배타)와 CREW_GOAL_REACHED뿐이라
   * 최대 {@link #MAX_ACHIEVEMENTS}개 안에 항상 든다. 혹시 잘리더라도 선점하지 않으므로 다음 저장에서 다시 뜬다.
   */
  private static final int WEEKLY_GOAL_TIER = 85;

  private final WorkoutSessionRepository workoutRepository;
  private final CrewMemberRepository crewMemberRepository;
  private final WeeklyGoalService weeklyGoalService;
  private final WeeklyGoalRepository weeklyGoalRepository;

  /** 내부 정렬용 — tier가 클수록 강한(드문) 성과라 먼저 노출된다. */
  private record Scored(int tier, Achievement achievement) {}

  /**
   * 이번 저장으로 누적 기록(총 거리·총 횟수)이 늘어난 양 — 누적 마일스톤을 이번에 넘었는지 가른다.
   * 단건 저장은 그 운동 하나({@link #of}). 가져오기는 한 요청에서 새로 저장한 기록 전체에서
   * "가져온 기록으로 바꾸기"로 지운 기록을 뺀 순증가분이다 — 바꾼 기록까지 새로 더한 것으로 보면
   * 이미 넘은 마일스톤이 다시 뜬다. 음수일 수도 있다(그러면 넘은 마일스톤이 없다).
   */
  public record Added(long distanceM, long runs) {
    public static Added of(WorkoutSession saved) {
      return new Added(saved.getDistanceM(), 1);
    }
  }

  /**
   * 읽기 전용이 아니다: 주간 목표 달성은 "이번 주에 이미 축하했는지"를 기록해야 주당 1회가 지켜진다.
   * 그 기록은 이 트랜잭션에 함께 묶여, 판정이 중간에 실패하면 같이 되돌아간다(다음 저장에서 다시 판정).
   */
  @Transactional
  public List<Achievement> evaluate(UUID userId, WorkoutSession saved) {
    return evaluate(userId, saved, Added.of(saved), Instant.now());
  }

  /**
   * 여러 운동을 한 번에 저장한 뒤(가져오기) 한 번만 판정한다. {@code saved}는 그중 가장 최근 운동으로,
   * 기간 성과(최장 거리·연속일·크루·주간 목표)의 기준이다. 누적 거리·횟수 마일스톤은 {@code added}로
   * 묶음 전체를 보고 판정해, 묶음 중간 운동이 넘긴 마일스톤도 한 번 뜬다.
   */
  @Transactional
  public List<Achievement> evaluate(UUID userId, WorkoutSession saved, Added added) {
    return evaluate(userId, saved, added, Instant.now());
  }

  List<Achievement> evaluate(UUID userId, WorkoutSession saved, Added added, Instant now) {
    int distanceM = saved.getDistanceM();
    // 묶음이면 기준 운동이 짧아도 묶음 전체가 의미 있으면 판정한다(단건은 둘이 같다).
    if (distanceM < MIN_MEANINGFUL_DISTANCE_M && added.distanceM() < MIN_MEANINGFUL_DISTANCE_M) {
      return List.of();
    }

    List<Scored> out = new ArrayList<>();

    // 현재 기간(오늘·이번 주·최근 30일·올해) 성과는 지금 시각의 "오늘"로 경계를 정한다. 저장된 운동
    // 날짜에서 경계를 만들면 모든 과거 운동이 자기 날짜의 "오늘/올해"에 포함되는 항진식이 되어 소급
    // 기록도 성과를 만든다. 그 "오늘"은 사용자 시간대(users.time_zone, 기기에서 동기화)로 정한다 —
    // 비교 대상인 started_at_local이 기기 벽시계라서다. KST로 정하면 해외 사용자는 오늘 뛴 운동이
    // "오늘"이 아니게 돼 연속일 성과가 거의 뜨지 않고, 이번 주 경계도 주간 목표(WeeklyGoalService)와
    // 어긋난다. 시간대가 없거나 잘못됐으면 KST로 본다(주간 목표와 같은 폴백).
    ZoneId zone = UserTimeZones.resolve(weeklyGoalRepository.findUserTimeZone(userId).orElse(null));
    LocalDate today = now.atZone(zone).toLocalDate();
    LocalDate refDate = saved.getStartedAtLocal().toLocalDate();
    LocalDateTime todayStart = today.atStartOfDay();
    // 크루 성과는 공동 마감이라 KST 유지 — 크루 월간 보드와 같은 경계(CrewRules)를 쓴다.
    OffsetDateTime monthStart = CrewRules.monthStartKst(now);

    WorkoutSessionRepository.WorkoutSummaryAggregate agg =
        workoutRepository.aggregateForUser(userId);
    long totalRuns = agg.getWorkoutCount();
    long totalDistanceM = agg.getTotalDistanceM();

    boolean firstRun = saved.getWorkoutType() == WorkoutType.GPS
        ? DirectRunning.isQualifyingGps(saved)
            && workoutRepository.findFirstQualifyingGpsId(userId).filter(id -> id.equals(saved.getId())).isPresent()
        : totalRuns <= 1;
    if (firstRun) {
      out.add(new Scored(100, Achievement.of("FIRST_RUN")));
    }
    if (totalRuns > 1) {
      addDistanceRecord(out, userId, saved, today);
      if (refDate.equals(today)) {
        addStreak(out, userId, todayStart);
      }
      addTotalDistanceMilestone(out, added.distanceM(), totalDistanceM);
      addTotalRunsMilestone(out, added.runs(), totalRuns);
    }

    if (!saved.getStartedAt().isBefore(monthStart)) {
      addCrewAchievements(out, userId, distanceM, monthStart);
    }

    // 주간 목표는 첫 러닝이어도 따로 의미가 있어(목표를 먼저 세우고 뛴 경우) 분기 밖에서 판정한다.
    Optional<WeeklyGoalReach> weeklyGoal = weeklyGoalService.reachedBy(userId, saved, today);
    weeklyGoal.ifPresent(reach -> out.add(new Scored(WEEKLY_GOAL_TIER, reach.achievement())));

    List<Achievement> ranked = out.stream()
        .sorted(Comparator.comparingInt(Scored::tier).reversed())
        .limit(MAX_ACHIEVEMENTS)
        .map(Scored::achievement)
        .toList();
    return claimWeeklyGoal(userId, weeklyGoal, ranked);
  }

  /**
   * 노출 목록에 든 주간 목표 달성만 "이번 주 축하함"으로 선점한다. 동시 저장 등으로 이미 다른 요청이
   * 선점했으면 이번 응답에서는 뺀다 — 같은 주에 축하 모달이 두 번 뜨지 않게.
   */
  private List<Achievement> claimWeeklyGoal(
      UUID userId, Optional<WeeklyGoalReach> weeklyGoal, List<Achievement> ranked) {
    if (weeklyGoal.isEmpty()) return ranked;
    WeeklyGoalReach reach = weeklyGoal.get();
    if (!ranked.contains(reach.achievement())) return ranked;
    if (weeklyGoalService.claim(userId, reach.weekStart())) return ranked;
    return ranked.stream().filter(a -> !a.equals(reach.achievement())).toList();
  }

  /** 역대 > 올해 > 최근 30일 > 이번 주 순으로 가장 강한 "최장 거리" 하나만 추가. */
  private void addDistanceRecord(
      List<Scored> out, UUID userId, WorkoutSession saved, LocalDate today) {
    int distanceM = saved.getDistanceM();
    if (distanceM < MIN_RECORD_DISTANCE_M) return;
    Long id = saved.getId();

    if (isLongestSince(userId, id, distanceM, EPOCH_LOCAL)) {
      out.add(new Scored(90, Achievement.of("ALL_TIME_DISTANCE", distanceM)));
      return;
    }
    LocalDateTime yearStart = today.withDayOfYear(1).atStartOfDay();
    if (!saved.getStartedAtLocal().isBefore(yearStart)
        && isLongestSince(userId, id, distanceM, yearStart)) {
      out.add(new Scored(70, Achievement.of("YEAR_DISTANCE", distanceM)));
      return;
    }
    LocalDateTime thirtyDaysAgo = today.minusDays(30).atStartOfDay();
    if (!saved.getStartedAtLocal().isBefore(thirtyDaysAgo)
        && isLongestSince(userId, id, distanceM, thirtyDaysAgo)) {
      out.add(new Scored(60, Achievement.of("MONTH30_DISTANCE", distanceM)));
      return;
    }
    LocalDateTime weekStart = WeekWindow.containing(today).from();
    if (!saved.getStartedAtLocal().isBefore(weekStart)
        && isLongestSince(userId, id, distanceM, weekStart)) {
      out.add(new Scored(50, Achievement.of("WEEK_DISTANCE", distanceM)));
    }
  }

  private boolean isLongestSince(UUID userId, Long excludeId, int distanceM, LocalDateTime from) {
    return workoutRepository.countRunsAtLeastDistanceSince(userId, excludeId, distanceM, from) == 0;
  }

  /** 오늘의 첫 운동일 때만, 현재 연속일이 마일스톤에 정확히 도달하면 성과. */
  private void addStreak(List<Scored> out, UUID userId, LocalDateTime todayStart) {
    // 같은 날 두 번째 러닝은 연속일을 바꾸지 않으므로 재발화하지 않게 오늘 첫 운동만 대상.
    if (workoutRepository.countByUserIdAndStartedAtLocalGreaterThanEqual(userId, todayStart) != 1) return;
    // 가장 최근 운동일을 포함하는 연속 구간 — 방금 저장한 오늘 운동이 그 끝이다.
    int streak = weeklyGoalRepository.findLatestStreak(userId).getStreak();
    if (contains(STREAK_MILESTONES, streak)) {
      out.add(new Scored(80, Achievement.of("STREAK", streak)));
    }
  }

  /** 이번 저장으로 누적 거리가 마일스톤(km)을 넘어섰으면 성과. */
  private void addTotalDistanceMilestone(List<Scored> out, long addedM, long totalDistanceM) {
    long km = highestCrossed(DISTANCE_MILESTONES_KM, totalDistanceM - addedM, totalDistanceM, 1000);
    if (km > 0) out.add(new Scored(75, Achievement.of("TOTAL_DISTANCE", km)));
  }

  /** 이번 저장으로 통산 횟수가 마일스톤을 넘어섰으면 성과(단건 저장은 정확히 도달한 경우와 같다). */
  private void addTotalRunsMilestone(List<Scored> out, long addedRuns, long totalRuns) {
    long runs = highestCrossed(RUN_COUNT_MILESTONES, totalRuns - addedRuns, totalRuns, 1);
    if (runs > 0) out.add(new Scored(65, Achievement.of("TOTAL_RUNS", runs)));
  }

  /**
   * (prev, current] 구간에서 넘어선 가장 높은 마일스톤, 없으면 0. {@code unit}은 마일스톤 값을
   * prev·current 단위로 바꾸는 배수다. 가져오기 묶음은 한 번에 여러 마일스톤을 넘을 수 있는데,
   * 가장 높은 하나만 보여 준다(아래 마일스톤은 그 안에 든다). 다음 판정은 이번 current부터라 같은
   * 마일스톤이 다시 뜨지 않는다.
   */
  private static long highestCrossed(long[] milestones, long prev, long current, long unit) {
    long found = 0;
    for (long m : milestones) {
      long threshold = m * unit;
      if (prev < threshold && current >= threshold) found = m;
    }
    return found;
  }

  /** 크루 소속이면: 이번 달 공통 개인 목표 달성/진행 + 이번 달 크루 내 순위. */
  private void addCrewAchievements(
      List<Scored> out, UUID userId, int distanceM, OffsetDateTime monthStart) {
    CrewMember membership = crewMemberRepository.findByUserId(userId).orElse(null);
    if (membership == null) return;
    Crew crew = membership.getCrew();

    List<CrewMemberRepository.MemberDistanceAgg> rows =
        crewMemberRepository.sumMemberDistanceSince(crew.getId(), monthStart);

    long myMonthDist = rows.stream()
        .filter(r -> r.getUserId().equals(userId))
        .mapToLong(CrewMemberRepository.MemberDistanceAgg::getDistanceM)
        .findFirst()
        .orElse(distanceM);

    addCrewGoal(out, crew, myMonthDist, distanceM);
    addCrewRank(out, rows, userId, crew.getId(), distanceM);
  }

  private void addCrewGoal(List<Scored> out, Crew crew, long myMonthDist, int distanceM) {
    BigDecimal goalKm = crew.getMonthGoalKm();
    if (goalKm == null) return;
    double goalM = goalKm.doubleValue() * 1000;
    if (goalM <= 0) return;

    long prev = myMonthDist - distanceM;
    double curPct = myMonthDist / goalM * 100;
    double prevPct = prev / goalM * 100;

    // 100% 돌파(달성)가 가장 강함.
    if (prevPct < 100 && curPct >= 100) {
      out.add(new Scored(88, Achievement.of("CREW_GOAL_REACHED")));
      return;
    }
    // 아직 미달이면, 이번 운동으로 새로 넘어선 진행 밴드(80% > 50%) 중 가장 높은 것 하나.
    for (int i = CREW_GOAL_BANDS.length - 1; i >= 0; i--) {
      long band = CREW_GOAL_BANDS[i];
      if (prevPct < band && curPct >= band) {
        out.add(new Scored(58, Achievement.of("CREW_GOAL_PROGRESS", band)));
        return;
      }
    }
  }

  private void addCrewRank(
      List<Scored> out, List<CrewMemberRepository.MemberDistanceAgg> rows,
      UUID userId, Long crewId, int distanceM) {
    int memberCount = crewMemberRepository.countByCrewId(crewId);
    if (memberCount < 3) return;

    // 이번 달 거리 내림차순 순위(0km 미기록 멤버는 rows에 없음 → 뛴 사람 중 순위).
    // 동거리는 동순위(나보다 엄격히 많이 뛴 사람 수 + 1) — 정렬 순서에 따라 등수가 흔들리지 않는다.
    long myDist = rows.stream()
        .filter(r -> r.getUserId().equals(userId))
        .mapToLong(CrewMemberRepository.MemberDistanceAgg::getDistanceM)
        .findFirst()
        .orElse(-1);
    if (myDist < 0) return;
    long previousMyDist = Math.max(0, myDist - distanceM);
    int previousRank =
        (int) rows.stream()
            .filter(r -> !r.getUserId().equals(userId))
            .filter(r -> r.getDistanceM() > previousMyDist)
            .count() + 1;
    int currentRank =
        (int) rows.stream()
            .filter(r -> !r.getUserId().equals(userId))
            .filter(r -> r.getDistanceM() > myDist)
            .count() + 1;
    if (currentRank <= 3 && currentRank < previousRank) {
      out.add(new Scored(55, Achievement.of("CREW_RANK", currentRank, memberCount)));
    }
  }

  private static boolean contains(long[] arr, long v) {
    for (long a : arr) if (a == v) return true;
    return false;
  }
}
