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
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** NSM sub-T 세션 수행 로그 — 기록(런 저장 직후)과 주간 진척 조회. */
@Service
@RequiredArgsConstructor
public class NsmSessionLogService {

  private static final Set<String> KINDS = Set.of("SHORT", "MEDIUM", "LONG");
  /** 렙 수 상한 — 플랜이 처방하는 렙은 한 자릿수~십여 회라 넉넉히 잡는다. */
  static final int MAX_REPS = 100;
  /** 목표 페이스 상한(초/km) — 20'00"/km. 역치 페이스 상한(10'00")에 sub-T 오프셋을 더해도 한참 안쪽. */
  static final int MAX_TARGET_PACE_SEC = 1200;

  private final NsmSessionLogRepository logRepository;
  private final TrainingPlanRepository trainingPlanRepository;
  private final WorkoutSessionRepository workoutSessionRepository;
  private final AppUserRepository appUserRepository;

  /**
   * sub-T 세션 수행을 기록한다. 같은 운동 기록으로 재전송되면 멱등하게 무시한다
   * (저장 재시도·동시 전송 모두 insert ... on conflict do nothing 한 문장으로 흡수).
   * 운동 기록은 본인 것이어야 한다 — 남의 workoutId로 유니크 슬롯을 선점하지 못하게.
   */
  @Transactional
  public void log(UUID userId, NsmSessionLogRequest req) {
    if (req.day() < 0 || req.day() > 6) {
      throw ApiException.badRequest("invalid_session_day");
    }
    if (req.kind() == null || !KINDS.contains(req.kind())) {
      throw ApiException.badRequest("invalid_session_kind");
    }
    if (!inRange(req.repsPlanned(), MAX_REPS) || !inRange(req.repsDone(), MAX_REPS)) {
      throw ApiException.badRequest("invalid_session_reps");
    }
    if (!inRange(req.targetPaceSec(), MAX_TARGET_PACE_SEC)) {
      throw ApiException.badRequest("invalid_session_pace");
    }
    if (req.workoutId() == null) {
      logRepository.save(NsmSessionLog.of(
          userId, null, req.day(), req.kind(),
          req.targetPaceSec(), req.repsPlanned(), req.repsDone(), req.completed()));
      return;
    }
    if (!workoutSessionRepository.existsByIdAndUserId(req.workoutId(), userId)) {
      throw ApiException.notFound("workout_not_found");
    }
    logRepository.insertForWorkoutIgnoringDuplicate(
        userId, req.workoutId(), (short) req.day(), req.kind(),
        req.targetPaceSec(), req.repsPlanned(), req.repsDone(), req.completed());
  }

  /** null(미전송)은 허용, 값이 있으면 0 이상 max 이하. */
  private static boolean inRange(Integer value, int max) {
    return value == null || (value >= 0 && value <= max);
  }

  /** 이번 주(사용자 현지 월요일 0시 기준 — 주간 목표와 같은 경계) 완주한 sub-T 세션 수 + 플랜상 목표 횟수. */
  @Transactional(readOnly = true)
  public NsmWeeklyProgressResponse weeklyProgress(UUID userId) {
    ZoneId zone = UserTimeZones.resolve(appUserRepository.findTimeZoneById(userId).orElse(null));
    OffsetDateTime weekStart = WeekWindow.containing(LocalDate.now(zone)).from()
        .atZone(zone)
        .toOffsetDateTime();
    long completed =
        logRepository.countByUserIdAndCompletedIsTrueAndCompletedAtGreaterThanEqual(userId, weekStart);
    int planned = trainingPlanRepository.findByUserId(userId)
        .map(plan -> plan.getSessionsPerWeek())
        .orElse(0);
    return new NsmWeeklyProgressResponse(completed, planned);
  }
}
