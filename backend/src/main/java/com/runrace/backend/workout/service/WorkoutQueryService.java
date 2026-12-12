package com.runrace.backend.workout.service;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.WorkoutType;
import com.runrace.backend.workout.dto.PreviousWorkoutDto;
import com.runrace.backend.workout.dto.WorkoutComparisonResponse;
import com.runrace.backend.workout.dto.WorkoutSummaryResponse;
import com.runrace.backend.workout.repository.WorkoutComparisonItem;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 운동 상세·요약·달력·비교 조회를 전담한다. */
@Service
@RequiredArgsConstructor
public class WorkoutQueryService {
  private static final int COMPARISON_LOOKBACK_DAYS = 30;

  private final WorkoutSessionRepository workoutSessionRepository;

  @Transactional(readOnly = true)
  public WorkoutSession getForUser(UUID userId, Long id) {
    return workoutSessionRepository
        .findDetailByIdAndUserId(id, userId)
        .orElseThrow(() -> ApiException.notFound("workout_not_found"));
  }

  /**
   * 공개 공유 조회. Health Connect에서 가져온 기록(IMPORTED)은 소유자 본인에게만 보이고,
   * 비회원·타인에게는 없는 기록과 똑같이 404를 준다(존재 여부도 드러내지 않는다).
   */
  @Transactional(readOnly = true)
  public WorkoutSession getForShare(Optional<UUID> viewerId, Long id) {
    WorkoutSession session = workoutSessionRepository
        .findById(id)
        .orElseThrow(() -> ApiException.notFound("workout_not_found"));
    if (session.getWorkoutType() == WorkoutType.IMPORTED
        && viewerId.filter(uid -> uid.equals(session.getUser().getId())).isEmpty()) {
      throw ApiException.notFound("workout_not_found");
    }
    return session;
  }

  @Transactional(readOnly = true)
  public WorkoutSummaryResponse summaryForUser(UUID userId) {
    WorkoutSessionRepository.WorkoutSummaryAggregate aggregate =
        workoutSessionRepository.aggregateForUser(userId);
    long totalDistanceM = aggregate.getTotalDistanceM();
    long totalDurationSec = aggregate.getTotalDurationSec();

    return new WorkoutSummaryResponse(
        totalDistanceM,
        totalDurationSec,
        (int) aggregate.getTotalCalories(),
        (int) aggregate.getWorkoutCount(),
        (int) aggregate.getWorkoutDayCount(),
        WorkoutInputValidation.avgPaceSecPerKm(totalDistanceM, totalDurationSec),
        workoutSessionRepository.maxStreakDaysForUser(userId));
  }

  /** 기록 달력 연도 경계는 기기 현지 날짜(started_at_local)를 따른다. */
  @Transactional(readOnly = true)
  public List<WorkoutSessionRepository.WorkoutListView> listForUserInYear(UUID userId, int year) {
    return listBetween(userId, LocalDate.of(year, 1, 1), LocalDate.of(year + 1, 1, 1));
  }

  /** Inclusive/exclusive workout dates in the device's stored local calendar. */
  @Transactional(readOnly = true)
  public List<WorkoutSessionRepository.WorkoutListView> listForUserInDateRange(
      UUID userId, LocalDate from, LocalDate to) {
    if (from.getYear() < 1 || to.isAfter(LocalDate.of(10000, 1, 1))
        || !from.isBefore(to) || from.plusDays(31).isBefore(to)) {
      throw ApiException.badRequest("invalid_workout_date_range");
    }
    return listBetween(userId, from, to);
  }

  private List<WorkoutSessionRepository.WorkoutListView> listBetween(
      UUID userId, LocalDate from, LocalDate to) {
    return workoutSessionRepository
        .findListByUserIdAndStartedAtLocalGreaterThanEqualAndStartedAtLocalLessThanOrderByStartedAtLocalDesc(
            userId, from.atStartOfDay(), to.atStartOfDay());
  }

  /** 최근 30일 평균 비교와 직전 기록을 반환한다. */
  @Transactional(readOnly = true)
  public WorkoutComparisonResponse getComparison(AuthPrincipal principal, Long id) {
    WorkoutSession current = getForUser(principal.userId(), id);
    OffsetDateTime from = current.getStartedAt().minusDays(COMPARISON_LOOKBACK_DAYS);
    List<WorkoutComparisonItem> recent = workoutSessionRepository.findRecentForComparison(
        principal.userId(), id, from, current.getStartedAt());
    PreviousWorkoutDto previous = findPreviousWorkout(
        principal.userId(), id, current.getStartedAt());
    if (recent.isEmpty()) return WorkoutComparisonResponse.builder().previous(previous).build();
    return averageComparison(recent, previous);
  }

  private PreviousWorkoutDto findPreviousWorkout(UUID userId, Long id, OffsetDateTime before) {
    return workoutSessionRepository
        .findPreviousForComparison(userId, id, before)
        .map(workout -> new PreviousWorkoutDto(
            workout.distanceM(), workout.durationSec(), workout.avgPaceSecPerKm()))
        .orElse(null);
  }

  private WorkoutComparisonResponse averageComparison(
      List<WorkoutComparisonItem> recent, PreviousWorkoutDto previous) {
    long totalDistance = 0;
    long totalDuration = 0;
    long paceSum = 0;
    int paceCount = 0;
    for (WorkoutComparisonItem workout : recent) {
      totalDistance += workout.distanceM();
      totalDuration += workout.durationSec();
      if (workout.avgPaceSecPerKm() != null) {
        paceSum += workout.avgPaceSecPerKm();
        paceCount++;
      }
    }

    return WorkoutComparisonResponse.builder()
        .recentCount(recent.size())
        .avgDistanceM((int) (totalDistance / recent.size()))
        .avgDurationSec((int) (totalDuration / recent.size()))
        .avgPaceSec(paceCount > 0 ? (int) (paceSum / paceCount) : null)
        .previous(previous)
        .build();
  }
}
