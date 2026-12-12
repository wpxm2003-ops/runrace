package com.runrace.backend.challenge.repository;

import com.runrace.backend.challenge.domain.ApprovalStatus;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import com.runrace.backend.challenge.dto.ChallengeWorkoutCursor;
import com.runrace.backend.challenge.dto.ChallengeWorkoutListItem;
import java.util.List;

/** QueryDSL 기반 커스텀 쿼리 — fetch join 조회. */
public interface ChallengeWorkoutRepositoryCustom {

  /**
   * 이 운동의 레이스 링크를 행 잠금(PESSIMISTIC_WRITE)으로 읽는다. challenge/user는 fetch join하지
   * 않는다 — 이후 레이스 행 잠금 재조회가 신선한 Challenge를 읽도록.
   * 마지막 두 투표가 거의 동시에 들어오면 잠금 없이는 서로의 커밋 전 상태를 못 봐
   * 둘 다 "전원 승인 아님"으로 끝나 PENDING에 영구 고착된다({@link com.runrace.backend.workout.service.IndoorRunVoteService#vote}).
   * 운동 삭제의 거리 되돌림({@link com.runrace.backend.challenge.service.ChallengeProgressService#reverseWorkoutDistance})도 쓴다.
   */
  List<ChallengeWorkout> findAllByWorkoutSessionIdForUpdate(Long workoutSessionId);

  /**
   * 승인된 반영 운동 목록 — 거리·시간 등 스칼라만 projection한다.
   * 엔티티(특히 대용량 path_json GPS 트랙)를 로딩하지 않아 전체 공개·대량 조회에도 안전하다.
   * 가져온 기록(IMPORTED)은 SQL에서 뺀다 — 공개 목록에 개별 기록이 나가면 안 된다
   * ({@link com.runrace.backend.challenge.service.ChallengeQueryService#listWorkouts}).
   */
  List<ChallengeWorkoutListItem> findApprovedNonImportedWorkoutListItems(Long challengeId);

  List<WorkoutListRow> findApprovedNonImportedWorkoutPage(
      Long challengeId, ChallengeWorkoutCursor cursor, int limit);

  record WorkoutListRow(ChallengeWorkoutListItem item, ChallengeWorkoutCursor cursor) {}

  /** 레이스에 반영된 운동 — 상태 필터. 시작일 내림차순 정렬이 계약에 포함된다. */
  List<ChallengeWorkout> findAllByChallengeIdAndApprovalStatus(
      Long challengeId, ApprovalStatus status);
}
