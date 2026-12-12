package com.runrace.backend.challenge.service;

import com.runrace.backend.challenge.domain.ApprovalStatus;
import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.ChallengeMember;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.challenge.repository.ChallengeWorkoutRepository;
import com.runrace.backend.common.Distance;
import com.runrace.backend.event.ChallengeEvents.MilestoneReachedEvent;
import com.runrace.backend.event.ChallengeEvents.RankOvertakeEvent;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.WorkoutType;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 레이스 진행(누적 거리) 엔진.
 * 운동 기록 반영/되돌림, 완주·마일스톤·추월 처리를 담당한다.
 * GPS 운동(WorkoutService)과 실내러닝 승인(IndoorApprovalService)이 공통으로 사용한다.
 */
@Service
@RequiredArgsConstructor
public class ChallengeProgressService {
  private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);
  /** 달성률 마일스톤 알림 임계값(%). */
  private static final int[] MILESTONE_PERCENTS = {50};

  private final ChallengeRepository challengeRepository;
  private final ChallengeMemberRepository challengeMemberRepository;
  private final ChallengeWorkoutRepository challengeWorkoutRepository;
  private final ApplicationEventPublisher eventPublisher;
  private final ChallengeLifecycleService challengeLifecycleService;
  private final RaceFinalizationService raceFinalization;

  /**
   * 사용자가 참여 중인 진행 레이스의 내 멤버 행과, 그 레이스의 전체 멤버(사전 로드).
   * {@link #resolveActiveChallengeMembers}가 만든다.
   */
  public record ActiveMembership(ChallengeMember member, List<ChallengeMember> allMembers) {
    /**
     * 지금도 진행 중·미완주인지 — 활성 조회(findAllActiveForUser)의 조건을 메모리 상태로 다시 본다.
     * 같은 트랜잭션에서 거리가 반영돼 완주하거나 레이스가 끝났으면 같은 엔티티에 이미 반영돼 있어,
     * 목록을 한 번 풀어 두고 여러 번 쓰는 호출자가 다시 조회하지 않고도 같은 판정을 얻는다.
     */
    public boolean isActive(OffsetDateTime now) {
      Challenge challenge = member.getChallenge();
      return member.getFinishedAt() == null
          && ChallengeService.hasStarted(challenge, now)
          && !ChallengeService.isEnded(challenge, now);
    }
  }

  /**
   * 운동 종료 시각 기준으로 GPS 거리를 반영한다. 마감 직후에는 기존 생명주기 배치 주기 안에
   * 도착했고 아직 결과가 확정되지 않은 레이스만 받는다. 완료 순서는 기존대로 서버 반영 순서다.
   * 반환값은 실제 반영된 레이스 ID이며 운동 저장 푸시가 다른 회차로 가는 것을 막는 데 쓴다.
   */
  @Transactional
  public List<Long> applyGpsWorkout(WorkoutSession session) {
    int distanceM = session.getDistanceM();
    if (distanceM <= 0) return List.of();
    UUID userId = session.getUser().getId();
    OffsetDateTime startedAt = session.getStartedAt();
    OffsetDateTime endedAt = session.getEndedAt();
    OffsetDateTime receivedAt = session.getCreatedAt();
    OffsetDateTime earliestPendingEndAt =
        receivedAt.minus(ChallengeScheduler.LIFECYCLE_SWEEP_INTERVAL_MS, ChronoUnit.MILLIS);
    List<Long> challengeIds = challengeMemberRepository.findGpsScoringChallengeIds(
        userId, startedAt, endedAt, receivedAt, earliestPendingEndAt);
    if (challengeIds.isEmpty()) return List.of();

    // 종료 확정·경품 조회와 동일한 레이스 잠금을 먼저 잡고, 잠금 대기 중 끝난 레이스를 다시 거른다.
    challengeRepository.findAllByIdsForUpdate(challengeIds);
    List<ChallengeMember> eligible = challengeMemberRepository.findGpsScoringMembers(
        userId, startedAt, endedAt, receivedAt, earliestPendingEndAt, challengeIds);
    OffsetDateTime appliedAt = OffsetDateTime.now();
    BigDecimal distanceKm = Distance.toKm(distanceM);
    List<Long> appliedIds = new ArrayList<>();
    for (ActiveMembership race : loadRosters(eligible, challengeIds, appliedAt)) {
      ChallengeMember member = race.member();
      Challenge challenge = member.getChallenge();
      if (challengeWorkoutRepository.existsByChallengeIdAndWorkoutSessionId(
          challenge.getId(), session.getId())) continue;

      applyDistanceToMemberWithContext(
          member, distanceKm, appliedAt, race.allMembers(), !ChallengeService.isEnded(challenge, appliedAt));
      challengeWorkoutRepository.save(ChallengeWorkout.builder()
          .challenge(challenge)
          .workoutSession(session)
          .user(member.getUser())
          .appliedDistanceM(distanceM)
          .createdAt(receivedAt)
          .build());
      appliedIds.add(challenge.getId());
    }
    return List.copyOf(appliedIds);
  }

  /**
   * 사용자가 현재 참여 중(진행 중·미완주)인 모든 레이스 멤버를 순회하며 {@code body}를 실행한다.
   * - 관련 레이스의 전체 멤버를 단일 쿼리로 사전 로드해 루프 내 N+1을 방지하고, {@code body}에 함께 넘긴다.
   * - 페이서 없이 방장 혼자인 레이스는 삭제({@link ChallengeLifecycleService#deleteIfSolo})하고 건너뛴다.
   *   페이서가 붙은 1인 레이스는 그대로 진행한다.
   * 실내러닝·가져온 운동의 승인 생성에서 사용한다.
   * 호출 측의 (읽기 전용이 아닌) 트랜잭션 안에서 실행되는 것을 전제로 한다.
   */
  public void forEachActiveChallengeMember(
      UUID userId, OffsetDateTime now,
      BiConsumer<ChallengeMember, List<ChallengeMember>> body) {
    for (ActiveMembership active : resolveActiveChallengeMembers(userId, now)) {
      body.accept(active.member(), active.allMembers());
    }
  }

  /**
   * {@link #forEachActiveChallengeMember}의 대상 목록만 푼다 — 레이스 잠금, 멤버 로드, 1인 레이스 정리까지.
   * 한 요청에서 여러 운동을 처리하는 호출자(가져오기)가 항목마다 다시 풀지 않고 재사용한다. 재사용할 때는
   * {@link ActiveMembership#isActive}로 그 사이 완주·종료를 거른다. 반환 순서는 멤버 id 순(잠금 순서 계약).
   * 호출 측의 (읽기 전용이 아닌) 트랜잭션 안에서 실행되는 것을 전제로 한다.
   */
  public List<ActiveMembership> resolveActiveChallengeMembers(UUID userId, OffsetDateTime now) {
    // 엔티티가 잠금 전에 영속성 컨텍스트에 선적재되지 않도록 스칼라 id만 먼저 조회한다
    // (선적재된 엔티티는 잠금 재조회로도 필드가 갱신되지 않는다). 정렬은 잠금 순서
    // 계약(교착 방지)이라 쿼리의 orderBy와 별개로 여기서도 보장한다.
    List<Long> challengeIds = challengeMemberRepository
        .findAllActiveChallengeIdsForUser(userId, now).stream()
        .sorted()
        .toList();
    if (challengeIds.isEmpty()) return List.of();

    // 동시 완주 시 승자·완주 판정이 레이스 조건에 빠지지 않도록, 관련 레이스 행을 정렬된
    // 순서로 미리 잠근다(교착 방지 — 크루 대항전 잠금과 동일 패턴). 이 잠금은 트랜잭션이
    // 끝날 때까지 유지되며, 그 안에서 이뤄지는 승자·완주 확정(onMemberProgress)을 직렬화한다.
    challengeRepository.findAllByIdsForUpdate(challengeIds);

    // 엔티티 로드는 잠금 이후에만 — 잠금 대기 중 다른 트랜잭션이 레이스를 끝냈다면
    // 이 활성 조회가 자연스럽게 걸러낸다.
    List<ChallengeMember> activeMembers =
        challengeMemberRepository.findAllActiveForUser(userId, now);
    return loadRosters(activeMembers, challengeIds, now);
  }

  private List<ActiveMembership> loadRosters(
      List<ChallengeMember> activeMembers, List<Long> challengeIds, OffsetDateTime now) {
    if (activeMembers.isEmpty()) return List.of();

    // N+1 방지: 관련 챌린지 전체 멤버를 단일 쿼리로 사전 로드
    Map<Long, List<ChallengeMember>> membersByChallenge =
        challengeMemberRepository.findAllByChallengeIdIn(challengeIds).stream()
            .collect(Collectors.groupingBy(m -> m.getChallenge().getId()));

    List<ActiveMembership> out = new ArrayList<>(activeMembers.size());
    for (ChallengeMember member : activeMembers) {
      Challenge challenge = member.getChallenge();
      // 페이서 없이 방장 혼자인 레이스는 삭제하고 거리 반영하지 않는다.
      if (challengeLifecycleService.deleteIfSolo(challenge, now)) continue;
      out.add(new ActiveMembership(
          member, membersByChallenge.getOrDefault(challenge.getId(), List.of())));
    }
    return out;
  }

  /** 가져오기에서 먼저 잠글 전체 집합. 완주가 풀린 레이스와 마감 후 추가된 GPS 링크도 포함한다. */
  public void lockRacesForImportReplacement(UUID userId, List<Long> workoutIds) {
    List<Long> raceIds = Stream.concat(
        challengeMemberRepository.findUnfinalizedRaceIdsForUser(userId).stream(),
        challengeWorkoutRepository.findRaceIdsForOwnedWorkouts(userId, workoutIds).stream())
        .distinct()
        .sorted()
        .toList();
    if (!raceIds.isEmpty()) challengeRepository.findAllByIdsForUpdate(raceIds);
  }

  /**
   * 멤버 누적 거리에 deltaKm를 더하고, 완주/마일스톤/추월 이벤트를 발행한다.
   * 실내러닝 승인 전용 단건 경로 — {@link #forEachActiveChallengeMember}를 거치지 않으므로
   * 여기서 직접 레이스 행을 잠근 뒤에야 멤버·전체 목록을 로드한다(잠금 대기 중 커밋된
   * 완주 상태를 stale하게 보지 않게). 호출자가 같은 레이스를 이미 잠갔다면 재잠금은
   * 같은 트랜잭션 재진입이라 무해한 no-op이다.
   * 진행 중 트랜잭션 안에서 호출되는 것을 전제로 한다.
   */
  public void applyDistanceToMember(
      Long challengeId, UUID userId, BigDecimal deltaKm, OffsetDateTime now) {
    challengeRepository.getRequiredForUpdate(challengeId);
    ChallengeMember member = challengeMemberRepository
        .findByChallengeIdAndUserId(challengeId, userId)
        .orElse(null);
    if (member == null) return;
    List<ChallengeMember> allMembers = challengeMemberRepository.findAllForChallenge(challengeId);
    applyDistanceToMemberWithContext(member, deltaKm, now, allMembers);
  }

  /**
   * 사전 로드된 챌린지 멤버 목록을 받아 거리를 반영한다.
   * {@link #forEachActiveChallengeMember} 경로에서 N+1 방지용으로 사용한다.
   */
  public void applyDistanceToMemberWithContext(
      ChallengeMember member, BigDecimal deltaKm, OffsetDateTime now,
      List<ChallengeMember> allChallengeMembers) {
    applyDistanceToMemberWithContext(member, deltaKm, now, allChallengeMembers, true);
  }

  private void applyDistanceToMemberWithContext(
      ChallengeMember member, BigDecimal deltaKm, OffsetDateTime now,
      List<ChallengeMember> allChallengeMembers, boolean publishProgress) {
    Challenge challenge = member.getChallenge();
    BigDecimal prevKm = member.getTotalKm();
    BigDecimal next = prevKm.add(deltaKm);
    BigDecimal goal = challenge.getGoalKm();

    member.addDistance(deltaKm, now);
    onMemberProgress(member, next, allChallengeMembers);
    challengeMemberRepository.save(member);
    // total_km이 확정 반영됐으므로 라이브(잠정) 값을 비운다 — 그대로 두면 다음 GET 조회가
    // total_km + live_km으로 이중합산한다. 엔티티 변이가 아니라 명시적 UPDATE인 이유는
    // 그 쿼리 주석 참조(@DynamicUpdate가 SET에서 빼버리는 경우가 있다).
    challengeMemberRepository.clearLiveOnConfirm(member.getId());

    if (publishProgress) {
      publishMilestoneEvents(member, prevKm, next, goal, allChallengeMembers);
      publishOvertakeEvent(member, prevKm, next, allChallengeMembers);
    }
  }

  /**
   * 멤버 누적 거리가 목표를 처음 달성하면 완주 시각과 최초 완주자를 기록한다. 전원 완주
   * 시에는 같은 승자를 유지한 채 레이스를 종료한다.
   *
   * <p>호출자는 레이스 행을 잠근 뒤 멤버 엔티티를 로드해야 한다. GPS 경로는
   * {@link #applyGpsWorkout}, 실내런은 {@link #applyDistanceToMember}가 이 순서를
   * 보장하므로 동시 완주도 커밋 순서대로 직렬화되고, 아래 finishedAt 목록도 최신 상태다.
   *
   * <p>사전 로드된 멤버 목록을 받아 findAllForChallenge 중복 조회를 방지하며,
   * applyDistanceToMemberWithContext 에서 호출된다(진행 중 트랜잭션 전제).
   */
  private void onMemberProgress(ChallengeMember member, BigDecimal nextTotalKm,
                                 List<ChallengeMember> allMembers) {
    Challenge challenge = member.getChallenge();
    if (nextTotalKm.compareTo(challenge.getGoalKm()) < 0 || member.getFinishedAt() != null) {
      return;
    }

    // 완주 시각은 반드시 잠금 획득 "이후"의 현재 시각이어야 한다. 호출자 진입 시점의
    // now를 재사용하면 잠금 대기 중 먼저 커밋된 완주자보다 과거 시각이 찍혀, 커밋
    // 순서(declareWinner의 승자)와 finishedAt 순서(final_rank·전적·등수 경품)가
    // 어긋날 수 있다 — 호출자 now로 통일하고 싶어도 하지 말 것(의도된 별도 now).
    OffsetDateTime finishedAt = OffsetDateTime.now();
    member.markFinished(finishedAt);
    AppUser winner = RaceFinalizationService.resolveWinner(challenge, allMembers, finishedAt);
    if (winner != null) {
      challenge.declareWinner(winner);
    }

    boolean allOtherFinished = challengeMemberRepository
        .countByChallengeIdAndIdNotAndFinishedAtIsNull(challenge.getId(), member.getId()) == 0;
    if (allOtherFinished) {
      raceFinalization.finalizeRace(challenge, allMembers, challenge.getWinner());
    } else {
      challengeRepository.save(challenge);
    }
  }

  /**
   * 운동 기록 삭제 시 호출. challenge_workout 링크를 찾아 적용된 거리를 총 거리에서 차감한다.
   * - 완주 처리된 멤버가 목표 이하로 내려가면 finishedAt을 초기화한다.
   * - 해당 멤버가 레이스 승자였으면 winner도 초기화한다.
   *
   * <p>레이스를 id 순으로 잠근 뒤 링크를 잠근다. 종료 확정도 레이스를 잠근 뒤 승인 대기 링크를
   * 닫으므로 이 순서를 공유한다. 호출자는 사용자 행을 잠가 그 운동의 추가 링크가 생기지 않게 한다.
   */
  @Transactional
  public void reverseWorkoutDistance(long workoutSessionId) {
    List<Long> raceIds = challengeWorkoutRepository.findRaceIdsForWorkout(workoutSessionId).stream()
        .sorted()
        .toList();
    if (!raceIds.isEmpty()) challengeRepository.findAllByIdsForUpdate(raceIds);
    List<ChallengeWorkout> links =
        challengeWorkoutRepository.findAllByWorkoutSessionIdForUpdate(workoutSessionId);
    List<ChallengeWorkout> applied = links.stream()
        // PENDING/REJECTED는 거리가 아직 반영되지 않았으므로 차감 불필요(아래 deleteAll에서 삭제됨)
        .filter(link -> link.getApprovalStatus() == ApprovalStatus.APPROVED)
        .sorted(Comparator.comparing(link -> link.getChallenge().getId()))
        .toList();
    for (ChallengeWorkout link : applied) {
      Challenge challenge = challengeRepository.getRequiredForUpdate(link.getChallenge().getId());
      // 마감 당시 집계값은 고정한다. 마감 뒤에 추가된 GPS는 결과 확정 전까지만 되돌릴 수 있다.
      if (isResultLocked(challenge, link)) {
        continue;
      }
      subtractAppliedDistance(challenge, link);
    }
    if (!links.isEmpty()) {
      challengeWorkoutRepository.deleteAll(links);
    }
  }

  /** 이미 반영된 링크의 거리를 해당 레이스 멤버의 누적 거리에서 되돌린다. 레이스 행은 잠긴 상태다. */
  private void subtractAppliedDistance(Challenge challenge, ChallengeWorkout link) {
    UUID userId = link.getUser().getId();
    BigDecimal subtractKm = Distance.toKm(link.getAppliedDistanceM());

    challengeMemberRepository
        .findByChallengeIdAndUserId(challenge.getId(), userId)
        .ifPresent(member -> {
          BigDecimal next = member.getTotalKm().subtract(subtractKm).max(BigDecimal.ZERO);
          member.setDistanceAndSync(next, OffsetDateTime.now());
          // 거리가 바뀌는 시점이므로 확정 반영과 같은 규칙으로 라이브를 리셋한다.
          challengeMemberRepository.clearLiveOnConfirm(member.getId());

          // 목표 미달로 내려가면 완주 상태 초기화
          if (member.getFinishedAt() != null
              && next.compareTo(challenge.getGoalKm()) < 0) {
            resetFinishState(challenge, member, userId);
          }
          challengeMemberRepository.save(member);
        });
  }

  /**
   * 완주와(그 멤버가 승자였다면) 승자를 되돌린다 — 차감으로 목표에 미달하게 된 멤버용.
   *
   * <p>여기 오는 레이스는 {@link #isResultLocked}를 통과한, 아직 결과가 확정되지 않은 레이스뿐이다.
   * 전원 완주로 끝났든 기간 만료로 끝났든 종료된 레이스의 결과(종료 상태·우승자·확정 순위)는
   * 되돌리지 않으므로 종료 해제나 final_rank 초기화는 필요 없다.
   */
  private void resetFinishState(Challenge challenge, ChallengeMember member, UUID userId) {
    member.resetFinished();
    if (challenge.getWinner() != null && challenge.getWinner().getId().equals(userId)) {
      challenge.clearWinner();
      challengeRepository.save(challenge);
    }
  }

  private static boolean isResultLocked(Challenge challenge, ChallengeWorkout link) {
    if (challenge.isEnded()) return true;
    OffsetDateTime endAt = challenge.getEndAt();
    if (endAt == null || !OffsetDateTime.now().isAfter(endAt)) return false;
    return link.getCreatedAt() == null
        || !link.getCreatedAt().isAfter(endAt)
        || link.getWorkoutSession().getWorkoutType() != WorkoutType.GPS;
  }

  private void publishMilestoneEvents(
      ChallengeMember member, BigDecimal prevKm, BigDecimal next,
      BigDecimal goal, List<ChallengeMember> allMembers) {

    String nickname = member.getUser().getNickname();
    UUID achieverId = member.getUser().getId();

    List<UUID> otherIds = allMembers.stream()
        .filter(m -> !m.getUser().getId().equals(achieverId))
        .filter(m -> m.getFinishedAt() == null)
        .map(m -> m.getUser().getId())
        .toList();

    if (otherIds.isEmpty()) return;

    for (int pct : MILESTONE_PERCENTS) {
      BigDecimal threshold = goal.multiply(BigDecimal.valueOf(pct))
          .divide(HUNDRED, 3, RoundingMode.HALF_UP);
      if (prevKm.compareTo(threshold) < 0 && next.compareTo(threshold) >= 0) {
        eventPublisher.publishEvent(new MilestoneReachedEvent(
            member.getChallenge().getId(), achieverId, nickname, otherIds));
      }
    }
  }

  private void publishOvertakeEvent(
      ChallengeMember member, BigDecimal prevKm, BigDecimal next,
      List<ChallengeMember> allMembers) {

    UUID overtakerId = member.getUser().getId();

    // prevKm < 상대방 km <= next 이면 추월 대상
    List<UUID> overtakenIds = allMembers.stream()
        .filter(m -> !m.getUser().getId().equals(overtakerId))
        .filter(m -> m.getTotalKm().compareTo(prevKm) > 0
                  && m.getTotalKm().compareTo(next) <= 0)
        .map(m -> m.getUser().getId())
        .toList();

    if (!overtakenIds.isEmpty()) {
      eventPublisher.publishEvent(new RankOvertakeEvent(
          member.getChallenge().getId(),
          overtakerId,
          member.getUser().getNickname(),
          overtakenIds));
    }
  }

}
