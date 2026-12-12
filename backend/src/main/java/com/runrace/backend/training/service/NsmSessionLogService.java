package com.runrace.backend.training.service;

import com.runrace.backend.activity.domain.UserTimeZones;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.goal.domain.WeekWindow;
import com.runrace.backend.training.domain.NsmSessionLog;
import com.runrace.backend.training.dto.NsmSessionLogRequest;
import com.runrace.backend.training.dto.NsmWeeklyProgressResponse;
import com.runrace.backend.training.repository.NsmSessionLogRepository;
import com.runrace.backend.training.repository.TrainingPlanRepository;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** NSM sub-T 세션 수행 로그 — 기록(런 저장 직후)과 주간 진척 조회. */
@Service
@RequiredArgsConstructor
public class NsmSessionLogService {

  private record Prescription(int workSeconds, int minReps, int maxReps) {}

  // A delayed log may predate a plan edit. Accept prescriptions from all released bands.
  private static final Map<String, Prescription> PRESCRIPTIONS = Map.of(
      "SHORT", new Prescription(180, 6, 10),
      "MEDIUM", new Prescription(360, 3, 5),
      "LONG", new Prescription(600, 2, 3));
  /** 목표 페이스 상한(초/km) — 20'00"/km. 역치 페이스 상한(10'00")에 sub-T 오프셋을 더해도 한참 안쪽. */
  static final int MAX_TARGET_PACE_SEC = 1200;

  private final NsmSessionLogRepository logRepository;
  private final TrainingPlanRepository trainingPlanRepository;
  private final WorkoutSessionRepository workoutSessionRepository;
  private final AppUserRepository appUserRepository;

  @Transactional
  public void log(UUID userId, NsmSessionLogRequest req) {
    if (req.workoutId() == null || req.workoutId() <= 0) {
      throw ApiException.badRequest("invalid_workout_id");
    }

    // Workout deletion, import replacement and account withdrawal all take this lock first.
    appUserRepository.getRequiredActiveForUpdate(userId);
    if (logRepository.existsByUserIdAndWorkoutId(userId, req.workoutId())) {
      return;
    }

    if (req.day() < 0 || req.day() > 6) {
      throw ApiException.badRequest("invalid_session_day");
    }
    Prescription prescription = req.kind() == null ? null : PRESCRIPTIONS.get(req.kind());
    if (prescription == null) {
      throw ApiException.badRequest("invalid_session_kind");
    }
    Integer planned = req.repsPlanned();
    Integer done = req.repsDone();
    if ((planned != null && (planned < prescription.minReps() || planned > prescription.maxReps()))
        || (done != null && (done < 0 || done > (planned == null ? 0 : planned)))) {
      throw ApiException.badRequest("invalid_session_reps");
    }
    if (req.completed() != (planned != null && planned.equals(done))) {
      throw ApiException.badRequest("invalid_session_completion");
    }
    Integer pace = req.targetPaceSec();
    if (pace != null && (pace <= 0 || pace > MAX_TARGET_PACE_SEC)) {
      throw ApiException.badRequest("invalid_session_pace");
    }

    var source = workoutSessionRepository.findNsmWorkoutSource(req.workoutId(), userId)
        .orElseThrow(() -> ApiException.notFound("workout_not_found"));
    if (done != null && source.getDurationSec() < done * prescription.workSeconds()) {
      throw ApiException.badRequest("insufficient_workout_duration");
    }

    logRepository.save(NsmSessionLog.of(
        userId, req.workoutId(), req.day(), req.kind(),
        pace, planned, done, req.completed(), source.getEndedAt().atOffset(ZoneOffset.UTC)));
  }

  /** 이번 주(사용자 현지 월요일 0시 기준 — 주간 목표와 같은 경계) 완주한 sub-T 세션 수 + 플랜상 목표 횟수. */
  @Transactional(readOnly = true)
  public NsmWeeklyProgressResponse weeklyProgress(UUID userId) {
    ZoneId zone = UserTimeZones.resolve(appUserRepository.findTimeZoneById(userId).orElse(null));
    WeekWindow week = WeekWindow.containing(LocalDate.now(zone));
    long completed =
        logRepository.countByUserIdAndCompletedIsTrueAndCompletedAtGreaterThanEqualAndCompletedAtLessThan(
            userId, week.from().atZone(zone).toOffsetDateTime(), week.to().atZone(zone).toOffsetDateTime());
    int planned = trainingPlanRepository.findByUserId(userId)
        .map(plan -> plan.getSessionsPerWeek())
        .orElse(0);
    return new NsmWeeklyProgressResponse(completed, planned);
  }
}
