package com.runrace.backend.challenge.repository;

import com.runrace.backend.challenge.domain.ChallengeMember;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** QueryDSL 기반 커스텀 쿼리 — fetch join·집계 등. */
public interface ChallengeMemberRepositoryCustom {

  /**
   * 한 레이스의 전체 참가자. <b>순서를 보장하지 않는다</b> — 필요한 정렬은 호출부가 한다.
   * 우연한 순서에 기대는 코드가 생기지 않도록 명시해 둔다.
   */
  List<ChallengeMember> findAllForChallenge(Long challengeId);

  /**
   * 활성 레이스 id만 — 멤버 엔티티를 로드하기 전에 잠금 대상을 정하기 위한 스칼라 조회.
   * 잠금 순서 계약을 위해 id 오름차순 정렬을 보장한다. 활성 판정 조건은
   * {@link #findAllActiveForUser}와 반드시 같은 집합이어야 한다(Impl에서 조건을 공유).
   */
  List<Long> findAllActiveChallengeIdsForUser(UUID userId, OffsetDateTime now);

  List<ChallengeMember> findAllActiveForUser(UUID userId, OffsetDateTime now);

  /** GPS 저장 후보. 종료 확정과 직렬화하기 위해 멤버 엔티티보다 먼저 레이스 ID만 읽는다. */
  List<Long> findGpsScoringChallengeIds(
      UUID userId, OffsetDateTime startedAt, OffsetDateTime endedAt,
      OffsetDateTime receivedAt, OffsetDateTime earliestPendingEndAt);

  /** 이미 잠근 레이스만 같은 자격 조건으로 다시 읽는다. */
  List<ChallengeMember> findGpsScoringMembers(
      UUID userId, OffsetDateTime startedAt, OffsetDateTime endedAt,
      OffsetDateTime receivedAt, OffsetDateTime earliestPendingEndAt, List<Long> lockedIds);

  /** 주어진 레이스 id들 중 사용자가 멤버인 것만 — 공개 목록의 "참여" 라벨용. */
  List<Long> findMemberChallengeIds(UUID userId, List<Long> ids);

  List<ChallengeMember> findAllByChallengeIdIn(List<Long> challengeIds);

  /**
   * 주어진 레이스들에서 지정한 사용자들의 멤버 행만 — 라이브 핑의 라이벌 격차 계산용.
   *
   * <p>{@link #findAllByChallengeIdIn}은 로스터 전체를 읽는데, 격차에 실제로 필요한 건 내가
   * 등록한 라이벌뿐이다. 대형 레이스에서는 핑 한 번이 수천 행을 읽고 대부분 버리게 된다.
   */
  List<ChallengeMember> findAllByChallengeIdInAndUserIdIn(
      List<Long> challengeIds, java.util.Collection<UUID> userIds);

  /** 진행 중인 레이스를 운동한 사용자와 함께 참가 중인 다른 사용자 목록. */
  List<SharedRaceParticipant> findSharedActiveRaceParticipants(UUID userId, OffsetDateTime now);

  List<SharedRaceParticipant> findSharedActiveRaceParticipants(
      UUID userId, OffsetDateTime now, List<Long> raceIds);

  /** 레이스별 멤버 수 — challengeId → count. 목록 API N+1 방지용. */
  Map<Long, Long> memberCountsByChallengeId(List<Long> ids);

  /** 한 레이스의 참여자 중 candidateIds에 속하는 user_id만 반환 — 엔티티 로드 없이 ID만 조회. */
  List<UUID> findParticipantIdsIn(Long challengeId, List<UUID> candidateIds);

  /**
   * 전적(head-to-head) 원시 쌍 — 끝난 레이스(final_rank 확정)에서 나(meId)와 상대들이
   * 함께 참여한 건마다 (상대 id, 내 순위, 상대 순위)를 반환한다. 승패 집계는 서비스에서.
   * 별도 집계 테이블 없이 self-join으로 모든 누적 히스토리를 도출한다.
   */
  List<HeadToHeadPair> findHeadToHeadPairs(UUID meId, List<UUID> opponentIds);

  /** 한 레이스에서 나와 상대의 확정 순위 한 쌍. */
  record HeadToHeadPair(UUID opponentId, int myRank, int opRank) {}

  /**
   * meId 기준 상대별 [승, 패] 집계 — 동순위는 무승부로 미집계.
   * {@link #findHeadToHeadPairs} 소비 규칙의 단일 출처(레이스 전적·라이벌 전적 공용).
   */
  default Map<UUID, int[]> headToHeadRecord(UUID meId, List<UUID> opponentIds) {
    Map<UUID, int[]> agg = new HashMap<>();
    for (HeadToHeadPair pair : findHeadToHeadPairs(meId, opponentIds)) {
      int[] wl = agg.computeIfAbsent(pair.opponentId(), k -> new int[2]);
      if (pair.myRank() < pair.opRank()) {
        wl[0]++;
      } else if (pair.myRank() > pair.opRank()) {
        wl[1]++;
      }
    }
    return agg;
  }

  record SharedRaceParticipant(UUID userId, Long challengeId) {}
}
