package com.runrace.backend.training.repository;

import com.runrace.backend.training.domain.NsmSessionLog;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface NsmSessionLogRepository extends JpaRepository<NsmSessionLog, Long> {

  /**
   * 운동 기록에 묶인 세션 로그를 넣는다. 같은 운동으로 이미 로깅됐으면(저장 재시도·동시 전송) 아무것도
   * 하지 않고 0을 반환한다 — 부분 유니크 인덱스 uq_nsm_session_log_workout을 on conflict로 흡수해
   * 트랜잭션을 rollback-only로 만들지 않는다. 오프라인 재시도에도 운동 종료 시각의 주차에 반영한다.
   * nullable 정수는 null 바인딩 타입 추론에 기대지 않게 캐스트한다.
   */
  @Modifying(flushAutomatically = true)
  @Query(value = """
      insert into nsm_session_log (user_id, workout_id, session_day, session_kind,
                                   target_pace_sec, reps_planned, reps_done, completed, completed_at)
      select :userId, :workoutId, :day, :kind,
              cast(:targetPaceSec as integer), cast(:repsPlanned as integer), cast(:repsDone as integer),
              :completed, workout.ended_at
      from workout_session workout
      where workout.id = :workoutId and workout.user_id = :userId
      on conflict (workout_id) where workout_id is not null do nothing
      """, nativeQuery = true)
  int insertForWorkoutIgnoringDuplicate(
      @Param("userId") UUID userId,
      @Param("workoutId") long workoutId,
      @Param("day") short day,
      @Param("kind") String kind,
      @Param("targetPaceSec") Integer targetPaceSec,
      @Param("repsPlanned") Integer repsPlanned,
      @Param("repsDone") Integer repsDone,
      @Param("completed") boolean completed);

  /** 기간 내 완주한 sub-T 세션 수(주간 진척 표시용). */
  long countByUserIdAndCompletedIsTrueAndCompletedAtGreaterThanEqual(
      UUID userId, OffsetDateTime from);

  /**
   * 전 기간 완주 세션(마이 리포트 누적 통계·블록 리포트 구간 집계용).
   * kind별 렙 수 합산은 서비스에서 계산한다(렙당 분수는 세션 종류에 귀속된 상수라 여기 둘 이유가 없다).
   */
  List<NsmSessionLog> findByUserIdAndCompletedIsTrue(UUID userId);

  /** 특정 구간(직전 재측정 ~ 이번 재측정) 완주 세션 — 블록 리포트용. */
  List<NsmSessionLog> findByUserIdAndCompletedIsTrueAndCompletedAtBetween(
      UUID userId, OffsetDateTime from, OffsetDateTime to);
}
