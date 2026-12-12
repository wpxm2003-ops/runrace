package com.runrace.backend.challenge.repository;

import com.querydsl.core.Tuple;
import com.querydsl.core.types.dsl.BooleanExpression;
import com.querydsl.jpa.impl.JPAQueryFactory;
import com.runrace.backend.challenge.domain.ChallengeMember;
import com.runrace.backend.challenge.domain.QChallengeMember;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;

@RequiredArgsConstructor
public class ChallengeMemberRepositoryImpl implements ChallengeMemberRepositoryCustom {

  private static final QChallengeMember member = QChallengeMember.challengeMember;

  private final JPAQueryFactory query;

  @Override
  public List<ChallengeMember> findAllForChallenge(Long challengeId) {
    // 정렬하지 않는다 — 소비자가 전부 자기 기준으로 다시 정렬하거나(순위 확정은
    // RACE_RESULT_ORDER, 상세는 라이브 반영 정렬) 순서와 무관하다(경품 추첨은 셔플).
    // total_km 정렬을 여기서 하면 결과에 반영되지도 않는 정렬이 조회마다 실행된다.
    return query.selectFrom(member)
        .join(member.user).fetchJoin()
        .where(member.challenge.id.eq(challengeId))
        .fetch();
  }

  /**
   * "진행 중·미완주 멤버" 활성 판정 조건 — 잠금 대상(id 조회)과 로드 대상(엔티티 조회)이
   * 반드시 같은 집합이어야 하므로 두 쿼리가 이 조건을 공유한다. 한쪽만 고치면 잠그지 않은
   * 레이스를 로드하거나 잠근 레이스를 빠뜨려 동시성 보장이 조용히 깨진다.
   */
  private static BooleanExpression[] activeForUser(UUID userId, OffsetDateTime now) {
    return new BooleanExpression[] {
        member.user.id.eq(userId),
        member.challenge.startAt.loe(now),
        member.challenge.endAt.isNull().or(member.challenge.endAt.goe(now)),
        member.challenge.isEnded.isFalse(),
        member.finishedAt.isNull(),
    };
  }

  @Override
  public List<Long> findAllActiveChallengeIdsForUser(UUID userId, OffsetDateTime now) {
    return query.select(member.challenge.id)
        .from(member)
        .where(activeForUser(userId, now))
        .orderBy(member.challenge.id.asc())
        .fetch();
  }

  @Override
  public List<ChallengeMember> findAllActiveForUser(UUID userId, OffsetDateTime now) {
    // 정렬은 잠금 순서 계약이다 — 확정 경로와 라이브 경로가 같은 행들을 서로 다른 순서로
    // 갱신하면 교착이 난다. 두 경로 모두 이 조회를 쓰므로 여기서 한 번에 고정한다.
    return query.selectFrom(member)
        .join(member.challenge).fetchJoin()
        .join(member.user).fetchJoin()
        .where(activeForUser(userId, now))
        .orderBy(member.id.asc())
        .fetch();
  }

  private static BooleanExpression gpsScoringEligibility(
      UUID userId, OffsetDateTime startedAt, OffsetDateTime endedAt,
      OffsetDateTime receivedAt, OffsetDateTime earliestPendingEndAt) {
    return member.user.id.eq(userId)
        .and(member.finishedAt.isNull())
        .and(member.challenge.isEnded.isFalse())
        .and(member.challenge.startAt.loe(receivedAt))
        // 시작 순간에 끝난 운동은 시작 전 운동이다. 이어지는 회차의 시작과 이전 회차의 종료가
        // 같은 순간이어도, 이 운동은 종료가 포함되는 앞 회차에서만 셀 수 있다.
        .and(member.challenge.startAt.lt(endedAt))
        .and(member.challenge.endAt.isNull().or(
            member.challenge.endAt.goe(endedAt)
                .and(member.challenge.endAt.goe(earliestPendingEndAt))))
        .and(member.joinedAt.isNull().or(member.joinedAt.loe(startedAt)));
  }

  @Override
  public List<Long> findGpsScoringChallengeIds(
      UUID userId, OffsetDateTime startedAt, OffsetDateTime endedAt,
      OffsetDateTime receivedAt, OffsetDateTime earliestPendingEndAt) {
    return query.select(member.challenge.id)
        .from(member)
        .where(gpsScoringEligibility(userId, startedAt, endedAt, receivedAt, earliestPendingEndAt))
        .orderBy(member.challenge.id.asc())
        .fetch();
  }

  @Override
  public List<ChallengeMember> findGpsScoringMembers(
      UUID userId, OffsetDateTime startedAt, OffsetDateTime endedAt,
      OffsetDateTime receivedAt, OffsetDateTime earliestPendingEndAt, List<Long> lockedIds) {
    return query.selectFrom(member)
        .join(member.challenge).fetchJoin()
        .join(member.user).fetchJoin()
        .where(member.challenge.id.in(lockedIds),
            gpsScoringEligibility(userId, startedAt, endedAt, receivedAt, earliestPendingEndAt))
        .orderBy(member.id.asc())
        .fetch();
  }

  @Override
  public List<Long> findMemberChallengeIds(UUID userId, List<Long> ids) {
    return query.select(member.challenge.id)
        .from(member)
        .where(member.user.id.eq(userId), member.challenge.id.in(ids))
        .fetch();
  }

  @Override
  public List<ChallengeMember> findAllByChallengeIdIn(List<Long> challengeIds) {
    return query.selectFrom(member)
        .join(member.user).fetchJoin()
        .where(member.challenge.id.in(challengeIds))
        .fetch();
  }

  @Override
  public List<ChallengeMember> findAllByChallengeIdInAndUserIdIn(
      List<Long> challengeIds, java.util.Collection<UUID> userIds) {
    if (userIds.isEmpty()) {
      return List.of();
    }
    return query.selectFrom(member)
        .join(member.user).fetchJoin()
        .where(member.challenge.id.in(challengeIds), member.user.id.in(userIds))
        .fetch();
  }

  @Override
  public List<SharedRaceParticipant> findSharedActiveRaceParticipants(UUID userId, OffsetDateTime now) {
    return findSharedActiveRaceParticipants(userId, now, null);
  }

  @Override
  public List<SharedRaceParticipant> findSharedActiveRaceParticipants(
      UUID userId, OffsetDateTime now, List<Long> raceIds) {
    if (raceIds != null && raceIds.isEmpty()) return List.of();
    QChallengeMember me = new QChallengeMember("raceWorkoutActor");
    QChallengeMember participant = new QChallengeMember("raceWorkoutParticipant");
    return query
        .select(participant.user.id, participant.challenge.id)
        .from(me)
        .join(participant).on(participant.challenge.id.eq(me.challenge.id))
        .where(
            me.user.id.eq(userId),
            participant.user.id.ne(userId),
            raceIds == null ? null : me.challenge.id.in(raceIds),
            me.challenge.startAt.loe(now),
            me.challenge.endAt.isNull().or(me.challenge.endAt.goe(now)),
            me.challenge.isEnded.isFalse())
        .orderBy(participant.user.id.asc(), participant.challenge.id.asc())
        .fetch()
        .stream()
        .map(row -> new SharedRaceParticipant(
            row.get(participant.user.id), row.get(participant.challenge.id)))
        .toList();
  }

  @Override
  public Map<Long, Long> memberCountsByChallengeId(List<Long> ids) {
    List<Tuple> rows = query.select(member.challenge.id, member.count())
        .from(member)
        .where(member.challenge.id.in(ids))
        .groupBy(member.challenge.id)
        .fetch();
    Map<Long, Long> counts = new HashMap<>();
    for (Tuple row : rows) {
      counts.put(row.get(member.challenge.id), row.get(member.count()));
    }
    return counts;
  }

  @Override
  public List<UUID> findParticipantIdsIn(Long challengeId, List<UUID> candidateIds) {
    if (candidateIds.isEmpty()) return List.of();
    return query.select(member.user.id)
        .from(member)
        .where(member.challenge.id.eq(challengeId), member.user.id.in(candidateIds))
        .fetch();
  }

  @Override
  public List<HeadToHeadPair> findHeadToHeadPairs(UUID meId, List<UUID> opponentIds) {
    if (opponentIds.isEmpty()) {
      return List.of();
    }
    QChallengeMember me = new QChallengeMember("me");
    QChallengeMember op = new QChallengeMember("op");
    List<Tuple> rows = query
        .select(op.user.id, me.finalRank, op.finalRank)
        .from(me)
        .join(op).on(op.challenge.id.eq(me.challenge.id))
        .where(
            me.user.id.eq(meId),
            op.user.id.in(opponentIds),
            me.finalRank.isNotNull(),
            op.finalRank.isNotNull())
        .fetch();
    return rows.stream()
        .map(r -> new HeadToHeadPair(
            r.get(op.user.id),
            r.get(me.finalRank),
            r.get(op.finalRank)))
        .toList();
  }
}
