package com.runrace.backend.returnrun;

import com.runrace.backend.activity.domain.UserTimeZones;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.goal.service.WeeklyGoalService;
import com.runrace.backend.goal.dto.WeeklyGoalResponse;
import com.runrace.backend.push.repository.DeviceTokenRepository;
import com.runrace.backend.push.service.PushGateway;
import com.runrace.backend.returnrun.PersonalRunRepository.Plan;
import com.runrace.backend.returnrun.PersonalRunning.Badge;
import com.runrace.backend.returnrun.PersonalRunning.Challenge;
import com.runrace.backend.returnrun.PersonalRunning.Growth;
import com.runrace.backend.returnrun.PersonalRunning.Phase;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class PersonalRunService {
  private final PersonalRunRepository repository;
  private final AppUserRepository users;
  private final DeviceTokenRepository tokens;
  private final PushGateway push;
  private final WeeklyGoalService goals;
  private final PersonalRunTime time;

  public record Overview(Challenge challenge, List<Badge> badges, long runs, long distanceM,
                         Long ghostId, Growth growth, PlanView plan, UUID planRevision, boolean pushAvailable,
                         WeeklyGoalResponse weeklyGoal, DailyMission dailyMission) {}
  public enum View { FULL, HOME, RECORDS, WORKOUT }
  public record PlanView(UUID revision, OffsetDateTime scheduledAt, LocalDate date, LocalTime time, String timeZone,
                         boolean reminderRequested, String status) {}
  public record PlanRequest(UUID revision, UUID previousRevision, LocalDate date, LocalTime time,
                            String timeZone, String offset, boolean reminderRequested) {}

  @Transactional(readOnly = true)
  public Overview get(UUID userId) {
    return overview(users.getRequired(userId), time.now());
  }

  @Transactional(readOnly = true)
  public Overview get(UUID userId, View view) {
    return overview(users.getRequired(userId), time.now(), view);
  }

  @Transactional
  public Overview restart(UUID userId) {
    AppUser user = lockUser(userId);
    OffsetDateTime now = time.now();
    Overview before = overview(user, now);
    if (before.challenge().phase() != Phase.EXPIRED) return before;
    repository.restart(userId, today(user, now));
    return overview(user, now);
  }

  @Transactional
  public List<Badge> claim(UUID userId, long workoutId) {
    return claim(userId, workoutId, false);
  }

  @Transactional
  public List<Badge> claim(UUID userId, long workoutId, boolean receipt) {
    AppUser user = lockUser(userId);
    if (receipt) {
      var delivery = repository.badgeDelivery(userId, workoutId);
      if (!delivery.isEmpty()) return delivery;
    }
    OffsetDateTime now = time.now();
    LocalDate today = today(user, now);
    var runs = repository.runs(userId, today, now);
    int count = 0;
    long distance = 0;
    PersonalRunning.Run current = null;
    for (var run : runs) {
      count++;
      distance += run.distanceM();
      if (run.id() == workoutId) {
        current = run;
        break;
      }
    }
    if (current == null) return List.of();
    Challenge challenge = PersonalRunning.challenge(runs, repository.restartedOn(userId), today);
    int position = count;
    long total = distance;
    long previous = distance - current.distanceM();
    boolean todayWorkout = current.date().equals(today);
    List<Badge> earned = PersonalRunning.badges(runs, challenge,
        todayWorkout ? goals.goalStreak(userId, today).best() : 0);
    return earned.stream()
        .filter(badge -> switch (badge) {
          case FIRST_RUN -> runs.getFirst().id() == workoutId;
          case TWO_IN_SEVEN -> Objects.equals(challenge.secondId(), workoutId);
          case THREE_RUNS -> position == 3;
          case TEN_KILOMETERS -> previous < 10_000 && total >= 10_000;
          case TWO_GOAL_WEEKS -> todayWorkout;
        })
        .filter(badge -> repository.claimBadge(userId, badge, receipt ? workoutId : null)).toList();
  }

  @Transactional
  public void acknowledgeBadges(UUID userId, long workoutId) {
    lockUser(userId);
    repository.acknowledgeBadges(userId, workoutId);
  }

  @Transactional
  public Overview savePlan(UUID userId, PlanRequest request) {
    AppUser user = lockUser(userId);
    OffsetDateTime now = time.now();
    Plan existing = repository.plan(userId);
    if (existing != null && existing.revision().equals(request.revision())) return overview(user, now);
    requireRevision(existing, request.previousRevision());
    repository.savePlan(userId, toPlan(request, now, pushAvailable(user)));
    return overview(user, now);
  }

  @Transactional
  public Overview cancelPlan(UUID userId, UUID revision) {
    AppUser user = lockUser(userId);
    Plan existing = repository.plan(userId);
    if (existing != null && !existing.cancelled()) {
      requireRevision(existing, revision);
      repository.cancelPlan(userId);
    }
    return overview(user, time.now());
  }

  static Plan toPlan(PlanRequest request, OffsetDateTime now, boolean canNotify) {
    if (request.revision() == null || request.date() == null || request.date().getYear() > 9999 || request.time() == null
        || request.time().getSecond() != 0 || request.time().getNano() != 0) {
      throw ApiException.badRequest("invalid_run_plan");
    }
    ZoneId zone = UserTimeZones.parse(request.timeZone())
        .orElseThrow(() -> ApiException.badRequest("invalid_run_plan"));
    LocalDateTime local = request.date().atTime(request.time());
    ZoneOffset offset;
    try {
      offset = ZoneOffset.of(request.offset() == null ? "" : request.offset());
    } catch (java.time.DateTimeException ex) {
      throw ApiException.badRequest("invalid_run_plan_time");
    }
    if (!zone.getRules().getValidOffsets(local).contains(offset)) {
      throw ApiException.badRequest("invalid_run_plan_time");
    }
    OffsetDateTime at = local.atOffset(offset);
    if (!at.isAfter(now)) {
      throw ApiException.badRequest("invalid_run_plan_time");
    }
    return new Plan(request.revision(), at, request.date(), request.time(), zone.getId(),
        request.reminderRequested() && canNotify, null, false);
  }

  private static void requireRevision(Plan existing, UUID revision) {
    if (!Objects.equals(existing == null ? null : existing.revision(), revision)) {
      throw ApiException.conflict("run_plan_changed");
    }
  }

  private Overview overview(AppUser user, OffsetDateTime now) {
    return overview(user, now, View.FULL);
  }

  private Overview overview(AppUser user, OffsetDateTime now, View view) {
    UUID id = user.getId();
    if (view == View.WORKOUT) {
      return new Overview(null, List.of(), 0, 0, repository.ghost(id, now), null, null, null, false, null, null);
    }
    LocalDate today = today(user, now);
    var history = repository.history(id, today, now);
    Challenge challenge = history.challenge(today);
    WeeklyGoalResponse week = view == View.HOME ? goals.status(id, today) : null;
    int bestGoalWeeks = week != null && week.goal() != null ? week.bestGoalWeeks() : goals.goalStreak(id, today).best();
    boolean records = view == View.RECORDS;
    Plan plan = records ? null : repository.plan(id);
    Growth growth = view == View.HOME ? null : PersonalRunning.growth(repository.runs(id, today, now, today.minusDays(13)), today);
    var nextDayAt = today.plusDays(1).atStartOfDay(UserTimeZones.resolve(user.getTimeZone())).toInstant();
    return new Overview(challenge, PersonalRunning.badges(history.runs(), history.distance(), challenge, bestGoalWeeks),
        history.runs(), history.distance(), records ? null : repository.ghost(id, now),
        growth, plan == null || plan.cancelled() ? null : view(id, plan, now),
        plan == null ? null : plan.revision(), !records && pushAvailable(user), week,
        records ? null : repository.dailyMission(id, today, now, nextDayAt));
  }

  private boolean pushAvailable(AppUser user) {
    return user.isPushEnabled() && push.available() && tokens.existsByUserId(user.getId());
  }

  private AppUser lockUser(UUID userId) {
    if (!repository.lockActiveUser(userId)) throw ApiException.notFound("user_not_found");
    return users.getRequired(userId);
  }

  boolean completed(UUID userId, Plan plan, OffsetDateTime now) {
    ZoneId zone = ZoneId.of(plan.timeZone());
    return repository.completed(userId, plan.localDate().atStartOfDay(zone).toOffsetDateTime(),
        plan.localDate().plusDays(1).atStartOfDay(zone).toOffsetDateTime(), now);
  }

  private PlanView view(UUID userId, Plan plan, OffsetDateTime now) {
    String status = completed(userId, plan, now) ? "COMPLETE"
        : plan.localDate().isBefore(now.atZoneSameInstant(ZoneId.of(plan.timeZone())).toLocalDate()) ? "PAST"
        : "PLANNED";
    return new PlanView(plan.revision(), plan.scheduledAt(), plan.localDate(), plan.localTime(), plan.timeZone(),
        plan.reminderRequested(), status);
  }

  private static LocalDate today(AppUser user, OffsetDateTime now) {
    return now.atZoneSameInstant(UserTimeZones.resolve(user.getTimeZone())).toLocalDate();
  }
}
