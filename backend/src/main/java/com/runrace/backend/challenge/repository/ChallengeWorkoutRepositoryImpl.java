package com.runrace.backend.challenge.repository;

import com.querydsl.core.Tuple;
import com.querydsl.jpa.impl.JPAQuery;
import com.querydsl.jpa.impl.JPAQueryFactory;
import com.runrace.backend.challenge.domain.ApprovalStatus;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import com.runrace.backend.challenge.domain.QChallengeWorkout;
import com.runrace.backend.challenge.dto.ChallengeWorkoutCursor;
import com.runrace.backend.challenge.dto.ChallengeWorkoutListItem;
import com.runrace.backend.common.IsoTime;
import com.runrace.backend.user.domain.QAppUser;
import com.runrace.backend.workout.domain.QWorkoutSession;
import com.runrace.backend.workout.domain.WorkoutType;
import jakarta.persistence.LockModeType;
import java.util.List;
import lombok.RequiredArgsConstructor;

@RequiredArgsConstructor
public class ChallengeWorkoutRepositoryImpl implements ChallengeWorkoutRepositoryCustom {

  private static final QChallengeWorkout cw = QChallengeWorkout.challengeWorkout;
  private static final QWorkoutSession ws = QWorkoutSession.workoutSession;
  private static final QAppUser user = QAppUser.appUser;

  private final JPAQueryFactory query;

  @Override
  public List<ChallengeWorkout> findAllByWorkoutSessionIdForUpdate(Long workoutSessionId) {
    // challenge/user를 fetch join하지 않는다 — 여기서 선적재하면 이후의 레이스 행 잠금
    // (findByIdForUpdate)이 이미 관리 중인 Challenge를 갱신 없이 돌려줘, 잠금 대기 중 다른
    // 트랜잭션이 끝낸 레이스를 stale 상태(isEnded=false)로 보게 된다. 호출 경로(투표→승인,
    // 운동 삭제→거리 되돌림)는 challenge/user의 id만 쓰므로 LAZY 프록시로 충분하다.
    return query.selectFrom(cw)
        .where(cw.workoutSession.id.eq(workoutSessionId))
        .setLockMode(LockModeType.PESSIMISTIC_WRITE)
        .fetch();
  }

  @Override
  public List<ChallengeWorkout> findAllByChallengeIdAndApprovalStatus(
      Long challengeId, ApprovalStatus status) {
    return query.selectFrom(cw)
        .join(cw.workoutSession, ws).fetchJoin()
        .join(cw.user).fetchJoin()
        .where(cw.challenge.id.eq(challengeId), cw.approvalStatus.eq(status))
        .orderBy(ws.startedAt.desc())
        .fetch();
  }

  @Override
  public List<ChallengeWorkoutListItem> findApprovedNonImportedWorkoutListItems(Long challengeId) {
    return approvedWorkoutRows(challengeId).fetch().stream().map(this::toListItem).toList();
  }

  @Override
  public List<WorkoutListRow> findApprovedNonImportedWorkoutPage(
      Long challengeId, ChallengeWorkoutCursor cursor, int limit) {
    var page = approvedWorkoutRows(challengeId).limit(limit);
    if (cursor != null) {
      page.where(ws.startedAt.lt(cursor.startedAt())
          .or(ws.startedAt.eq(cursor.startedAt()).and(cw.id.lt(cursor.linkId()))));
    }
    return page.fetch().stream()
        .map(row -> new WorkoutListRow(toListItem(row),
            new ChallengeWorkoutCursor(row.get(ws.startedAt), row.get(cw.id))))
        .toList();
  }

  private JPAQuery<Tuple> approvedWorkoutRows(Long challengeId) {
    // 엔티티 fetch join은 대용량 path_json(GPS 트랙)까지 로딩해 힙을 폭증시킨다.
    // 목록에 필요한 스칼라 컬럼만 projection해 path_json을 읽지 않는다.
    return query
        .select(cw.id, user.id, user.nickname, ws.startedAt, ws.endedAt,
            ws.durationSec, ws.distanceM, ws.workoutType)
        .from(cw)
        .join(cw.workoutSession, ws)
        .join(cw.user, user)
        .where(cw.challenge.id.eq(challengeId), cw.approvalStatus.eq(ApprovalStatus.APPROVED),
            ws.workoutType.ne(WorkoutType.IMPORTED))
        .orderBy(ws.startedAt.desc(), cw.id.desc());
  }

  private ChallengeWorkoutListItem toListItem(Tuple row) {
    WorkoutType type = row.get(ws.workoutType);
    return new ChallengeWorkoutListItem(
        row.get(user.id),
        row.get(user.nickname),
        IsoTime.format(row.get(ws.startedAt)),
        IsoTime.format(row.get(ws.endedAt)),
        row.get(ws.durationSec),
        row.get(ws.distanceM),
        (type != null ? type : WorkoutType.GPS).name());
  }
}
