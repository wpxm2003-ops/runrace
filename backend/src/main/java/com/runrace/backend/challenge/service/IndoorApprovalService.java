package com.runrace.backend.challenge.service;

import com.runrace.backend.challenge.domain.ApprovalStatus;
import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.ChallengeMember;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import com.runrace.backend.challenge.domain.IndoorRunApproval;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.challenge.repository.ChallengeWorkoutRepository;
import com.runrace.backend.challenge.repository.IndoorRunApprovalRepository;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.Distance;
import com.runrace.backend.common.IsoTime;
import com.runrace.backend.challenge.dto.PendingApprovalResponse;
import com.runrace.backend.challenge.dto.RejectedApprovalResponse;
import com.runrace.backend.challenge.service.ChallengeProgressService.ActiveMembership;
import com.runrace.backend.event.WorkoutEvents;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.WorkoutType;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 실내러닝(러닝머신) 승인 워크플로우.
 * 레이스 구성원 투표로 거리 반영 여부를 결정한다.
 * 전원 승인 시 거리 반영은 {@link ChallengeProgressService}에 위임한다.
 */
@Service
@RequiredArgsConstructor
public class IndoorApprovalService {
  private final ChallengeMemberRepository challengeMemberRepository;
  private final ChallengeRepository challengeRepository;
  private final ChallengeWorkoutRepository challengeWorkoutRepository;
  private final IndoorRunApprovalRepository indoorRunApprovalRepository;
  private final ChallengeProgressService challengeProgressService;
  private final ApplicationEventPublisher eventPublisher;

  /** 실내러닝 — 레이스별 PENDING ChallengeWorkout + 개별 승인 행 생성. */
  @Transactional
  public void createPendingIndoorApprovals(UUID userId, WorkoutSession session, int distanceM) {
    if (distanceM <= 0) return;
    OffsetDateTime now = OffsetDateTime.now();
    challengeProgressService.forEachActiveChallengeMember(userId, now, (member, allMembers) -> {
      PendingRequest request =
          createPendingApproval(userId, session, distanceM, false, member, allMembers, now);
      if (request != null) {
        eventPublisher.publishEvent(new WorkoutEvents.IndoorRunPendingApprovalEvent(
            request.challengeWorkoutId(), request.challengeId(), userId, request.voterIds(),
            request.nickname()));
      }
    });
  }

  /**
   * 가져오기 요청 한 번 동안 쓸 진행 중 레이스 — 레이스 잠금·멤버 로드·1인 레이스 정리를 항목마다
   * 하지 않고 한 번만 한다. 결과를 {@link #createPendingImportApprovals}에 넘긴다.
   * 호출 측의 (읽기 전용이 아닌) 트랜잭션 안에서 실행되는 것을 전제로 한다.
   */
  public List<ActiveMembership> activeRacesForImport(UUID userId, OffsetDateTime now) {
    return challengeProgressService.resolveActiveChallengeMembers(userId, now);
  }

  public void lockRacesForImportReplacement(UUID userId, List<Long> workoutIds) {
    challengeProgressService.lockRacesForImportReplacement(userId, workoutIds);
  }

  /** 투표권을 확인하고 결과 확정과 같은 순서로 전체 연결 레이스를 링크보다 먼저 잠근다. */
  public boolean lockRacesForVote(UUID voterId, long workoutId) {
    List<Long> raceIds = challengeWorkoutRepository.findVoterRaceIdsForWorkout(voterId, workoutId).stream()
        .sorted()
        .toList();
    if (raceIds.isEmpty()) return false;
    challengeRepository.findAllByIdsForUpdate(raceIds);
    return true;
  }

  /**
   * 외부 건강 허브에서 가져온 러닝 — 실내런과 같은 구성원 승인 절차를 거친다
   * (product-positioning.md 7장: 유입 경로를 이유로 안티치팅 예외를 두지 않는다).
   *
   * <p>실내런과 달리 가져온 기록은 며칠 전 운동일 수 있다. 진행 중인 레이스라도 이 운동이 그 레이스
   * 기간 안에, 그리고 내가 참가한 뒤에 시작한 경우에만 승인 대기를 만든다 — 그렇지 않으면 참가 전
   * 운동을 끌어와 순위를 바꿀 수 있다.
   *
   * <p>{@code activeRaces}는 같은 요청에서 {@link #activeRacesForImport}로 푼 목록이다. 앞 항목이 투표
   * 없이 바로 반영돼(페이서 1인 레이스) 완주했거나 레이스가 끝났을 수 있어 항목마다
   * {@link ActiveMembership#isActive}로 다시 거른다 — 항목마다 새로 조회하던 때와 같은 판정이다.
   * 기존 기록을 지워(바꾸기) 끝난 완주가 풀릴 수 있는 경우는 호출자가 목록을 다시 푼다.
   *
   * <p>승인 요청 푸시는 여기서 바로 발행하지 않고 {@code requests}에 레이스별로 모은다 — 30일 백필처럼
   * 여러 건을 한 번에 가져오면 항목마다 푸시가 가서 투표자에게 폭탄이 된다. 호출자가 저장을 다 마친 뒤
   * 같은 트랜잭션 안에서 {@link #publishImportApprovalRequests}로 레이스당 한 건씩 발행한다.
   */
  @Transactional
  public void createPendingImportApprovals(
      UUID userId, WorkoutSession session, int distanceM, List<ActiveMembership> activeRaces,
      ImportApprovalRequests requests) {
    if (distanceM <= 0) return;
    OffsetDateTime now = OffsetDateTime.now();
    for (ActiveMembership race : activeRaces) {
      if (!race.isActive(now)) continue;
      PendingRequest request = createPendingApproval(
          userId, session, distanceM, true, race.member(), race.allMembers(), now);
      if (request != null) requests.add(request.challengeId(), request.voterIds(), request.nickname());
    }
  }

  /**
   * 가져오기 요청 한 번 동안 모은 승인 요청을 레이스당 이벤트 한 건으로 발행한다. 푸시는 커밋 뒤에
   * 가므로(AFTER_COMMIT) 가져오기 트랜잭션 안에서 불러야 한다 — 롤백되면 아무것도 가지 않는다.
   */
  public void publishImportApprovalRequests(UUID submitterUserId, ImportApprovalRequests requests) {
    requests.byRace.forEach((challengeId, race) ->
        eventPublisher.publishEvent(new WorkoutEvents.ImportApprovalsRequestedEvent(
            challengeId, submitterUserId, List.copyOf(race.voterIds), race.nickname, race.count)));
  }

  /**
   * 가져오기 요청 한 번 동안 만든 승인 대기를 레이스별로 모은다(레이스 순서 유지). 투표자는 합집합이다 —
   * 바꾸기로 진행 중 레이스를 다시 풀면 그 사이 구성원이 달라졌을 수 있다.
   */
  public static final class ImportApprovalRequests {
    private final Map<Long, RaceRequests> byRace = new LinkedHashMap<>();

    void add(long challengeId, List<UUID> voterIds, String nickname) {
      RaceRequests race = byRace.computeIfAbsent(challengeId, id -> new RaceRequests(nickname));
      race.voterIds.addAll(voterIds);
      race.count++;
    }
  }

  /** 한 레이스에 모인 승인 요청 — 투표자 합집합, 제출자 닉네임, 승인 대기 수. */
  private static final class RaceRequests {
    private final Set<UUID> voterIds = new LinkedHashSet<>();
    private final String nickname;
    private int count;

    RaceRequests(String nickname) {
      this.nickname = nickname;
    }
  }

  /** 투표가 필요한 승인 대기를 하나 만들었을 때의 요청 정보 — 승인 요청 푸시에 쓴다. */
  private record PendingRequest(
      long challengeWorkoutId, long challengeId, List<UUID> voterIds, String nickname) {}

  /** 가져온 운동이 이 레이스(이 참가자)의 반영 구간 안에서 시작했는지. */
  static boolean startedWithinRaceWindow(WorkoutSession session, ChallengeMember member) {
    OffsetDateTime started = session.getStartedAt();
    Challenge challenge = member.getChallenge();
    if (started.isBefore(challenge.getStartAt())) return false;
    if (challenge.getEndAt() != null && !started.isBefore(challenge.getEndAt())) return false;
    OffsetDateTime joinedAt = member.getJoinedAt();
    return joinedAt == null || !started.isBefore(joinedAt);
  }

  /**
   * 진행 중 레이스 하나에 이 운동의 승인 대기(링크 + 투표 행)를 만든다. 승인 요청 푸시는 호출자가 보낸다.
   *
   * @return 투표자가 있어 승인 요청을 보내야 하면 그 정보. 만들지 않았거나(반영 구간 밖·이미 등록됨)
   *     투표자가 없어 바로 승인했으면 null
   */
  private PendingRequest createPendingApproval(
      UUID userId, WorkoutSession session, int distanceM, boolean imported,
      ChallengeMember member, List<ChallengeMember> allMembers, OffsetDateTime now) {
    if (imported && !startedWithinRaceWindow(session, member)) return null;
    Challenge challenge = member.getChallenge();
    // 같은 레이스에 이미 등록된 운동이면 중복 승인 요청을 만들지 않는다
    if (challengeWorkoutRepository.existsByChallengeIdAndWorkoutSessionId(
        challenge.getId(), session.getId())) return null;

    // 승인 대기 상태의 레이스-운동 링크 생성
    ChallengeWorkout saved = savePendingChallengeWorkout(challenge, session, member, distanceM, now);

    // 본인을 제외한 구성원에게 투표 행 생성
    List<UUID> voterIds = createApprovalVotes(saved, allMembers, userId, now);

    // 투표자가 없으면 즉시 승인. 페이서와 겨루는 1인 레이스가 그렇다(승인할 다른 사람이 없다).
    // 페이서 없는 1인 레이스는 활성 레이스를 풀 때 지운다(deleteIfSolo).
    if (voterIds.isEmpty()) {
      approveWithoutVote(saved);
      return null;
    }
    return new PendingRequest(
        saved.getId(), challenge.getId(), voterIds, member.getUser().getNickname());
  }

  private ChallengeWorkout savePendingChallengeWorkout(
      Challenge challenge, WorkoutSession session, ChallengeMember member,
      int distanceM, OffsetDateTime now) {
    return challengeWorkoutRepository.save(ChallengeWorkout.builder()
        .challenge(challenge)
        .workoutSession(session)
        .user(member.getUser())
        .appliedDistanceM(distanceM)
        .approvalStatus(ApprovalStatus.PENDING)
        .createdAt(now)
        .build());
  }

  /** 본인을 제외한 레이스 구성원의 투표 행을 만들고, 투표자 ID 목록을 돌려준다. */
  private List<UUID> createApprovalVotes(
      ChallengeWorkout saved, List<ChallengeMember> allMembers, UUID userId, OffsetDateTime now) {
    List<UUID> voterIds = new ArrayList<>();
    List<IndoorRunApproval> approvals = new ArrayList<>();
    for (ChallengeMember voter : allMembers) {
      if (voter.getUser().getId().equals(userId)) continue;
      approvals.add(IndoorRunApproval.builder()
          .challengeWorkout(saved)
          .voter(voter.getUser())
          .createdAt(now)
          .build());
      voterIds.add(voter.getUser().getId());
    }
    indoorRunApprovalRepository.saveAll(approvals);
    return voterIds;
  }

  /**
   * 투표자가 없어 승인 절차를 건너뛰고 바로 거리까지 반영한다(안전장치 — 위 호출부 주석 참고).
   * 상태 전이(PENDING → APPROVED)와 거리
   * 반영은 {@link #applyApprovedIndoorRun}이 한 번에 한다 — 여기서 먼저 APPROVED로 바꾸면 그 메서드가
   * "이미 처리됨"으로 보고 건너뛰어 거리가 반영되지 않는다.
   */
  private void approveWithoutVote(ChallengeWorkout saved) {
    applyApprovedIndoorRun(saved.getId());
  }

  /** 해당 ChallengeWorkout의 모든 투표가 승인 상태인지 — 전원 승인 판정(거리 반영 트리거용). */
  public boolean isFullyApproved(Long challengeWorkoutId) {
    return indoorRunApprovalRepository.findAllByChallengeWorkoutId(challengeWorkoutId).stream()
        .allMatch(a -> Boolean.TRUE.equals(a.getApproved()));
  }

  /** 전원 승인 시 호출 — 거리를 레이스 멤버 기록에 반영한다.
   * PENDING이 아니면 skip(동시 투표·재호출 멱등성). 이미 종료된 레이스면 거리·알림 반영 없이
   * REJECTED로 닫아 대기 목록에서만 내린다(순위·경품 결과 불변 유지).
   *
   * <p>이 멱등성은 {@link com.runrace.backend.workout.service.IndoorRunVoteService#vote}가
   * {@code findAllByWorkoutSessionIdForUpdate}로 대상 행에 PESSIMISTIC_WRITE 잠금을 걸어주는 덕에
   * 실제로 보장된다 — 각 투표 트랜잭션은 자기 차례에 잠금을 얻고 나서야 진행하므로,
   * 두 번째 트랜잭션이 여기 들어올 때는 이미 첫 번째가 반영한 APPROVED 상태를 정확히 본다.
   *
   * <p>같은 클래스의 {@link #approveWithoutVote}도 이 메서드를 부른다(self-invocation이라 프록시 미적용).
   * 전파가 기본값 REQUIRED라 어느 경로든 호출자의 트랜잭션에 합류하므로 동작은 동일하다 —
   * <b>단 여기를 REQUIRES_NEW 등으로 바꾸면 내부 호출 경로만 조용히 그 설정을 무시한다.</b> */
  @Transactional
  public void applyApprovedIndoorRun(Long challengeWorkoutId) {
    ChallengeWorkout cw = challengeWorkoutRepository.findById(challengeWorkoutId)
        .orElseThrow(() -> ApiException.notFound("challenge_workout_not_found"));

    // 동시 투표나 재호출로 이미 처리된 경우 — 거리 이중 반영·상태 재전이 방지
    if (cw.getApprovalStatus() != ApprovalStatus.PENDING) return;

    Long challengeId = cw.getChallenge().getId();
    UUID userId = cw.getUser().getId();
    BigDecimal distanceKm = Distance.toKm(cw.getAppliedDistanceM());
    OffsetDateTime now = OffsetDateTime.now();

    // 종료된 레이스의 순위·경품 결과는 불변이다. 마지막 승인이 늦게 도착한 실내런은
    // REJECTED 상태로 닫아 대기 목록에서 제거하되, 거리와 승인 알림은 반영하지 않는다.
    Challenge challenge = challengeRepository.getRequiredForUpdate(challengeId);
    if (ChallengeService.isEnded(challenge, now)) {
      cw.reject();
      challengeWorkoutRepository.save(cw);
      return;
    }

    cw.approve();
    challengeWorkoutRepository.save(cw);
    challengeProgressService.applyDistanceToMember(challengeId, userId, distanceKm, now);

    eventPublisher.publishEvent(new WorkoutEvents.IndoorRunApprovedEvent(challengeWorkoutId, userId));
  }

  /** 레이스 멤버만 승인 목록을 볼 수 있게 한다(비멤버 데이터 노출 차단). */
  private void requireMember(Long challengeId, UUID viewerUserId) {
    if (challengeMemberRepository.findByChallengeIdAndUserId(challengeId, viewerUserId).isEmpty()) {
      throw ApiException.forbidden("not_a_member");
    }
  }

  /** 레이스의 승인 대기 중인 실내러닝 목록. */
  @Transactional(readOnly = true)
  public List<PendingApprovalResponse> getPendingApprovals(Long challengeId, UUID viewerUserId) {
    requireMember(challengeId, viewerUserId);
    List<ChallengeWorkout> pending = challengeWorkoutRepository
        .findAllByChallengeIdAndApprovalStatus(challengeId, ApprovalStatus.PENDING);

    Map<Long, List<IndoorRunApproval>> votesByWorkout = votesByChallengeWorkout(pending);

    return pending.stream()
        .map(cw -> toPendingResponse(cw, votesByWorkout.getOrDefault(cw.getId(), List.of()), viewerUserId))
        .toList();
  }

  private PendingApprovalResponse toPendingResponse(
      ChallengeWorkout cw, List<IndoorRunApproval> votes, UUID viewerUserId) {
    WorkoutSession ws = cw.getWorkoutSession();
    VoteTally tally = VoteTally.of(votes, viewerUserId);
    boolean imported = isImported(ws);
    return new PendingApprovalResponse(
        cw.getId(),
        ws.getId(),
        cw.getUser().getNickname(),
        ws.getDistanceM(),
        ws.getDurationSec(),
        imported ? null : ws.getAvgPaceSecPerKm(),
        imported ? null : ws.getImageUrl(),
        imported ? null : IsoTime.format(ws.getStartedAt()),
        tally.myVote(),
        tally.canVote(),
        tally.total(),
        tally.approvedCount(),
        ws.getWorkoutType().name(),
        ws.getExternalApp());
  }

  /** 한 실내러닝에 대한 투표 집계 — 뷰어 관점(내 투표·투표권 여부) 포함. */
  private record VoteTally(int total, int approvedCount, Boolean myVote, boolean canVote) {
    static VoteTally of(List<IndoorRunApproval> votes, UUID viewerUserId) {
      int approved = (int) votes.stream().filter(v -> Boolean.TRUE.equals(v.getApproved())).count();
      boolean canVote = votes.stream().anyMatch(v -> v.getVoter().getId().equals(viewerUserId));
      Boolean myVote = canVote
          ? votes.stream()
              .filter(v -> v.getVoter().getId().equals(viewerUserId))
              .findFirst()
              .map(IndoorRunApproval::getApproved)
              .orElse(null)
          : null;
      return new VoteTally(votes.size(), approved, myVote, canVote);
    }
  }

  /** 레이스의 거부된 실내러닝 목록. */
  @Transactional(readOnly = true)
  public List<RejectedApprovalResponse> getRejectedApprovals(Long challengeId, UUID viewerUserId) {
    requireMember(challengeId, viewerUserId);
    List<ChallengeWorkout> rejected = challengeWorkoutRepository
        .findAllByChallengeIdAndApprovalStatus(challengeId, ApprovalStatus.REJECTED);

    Map<Long, List<IndoorRunApproval>> votesByWorkout = votesByChallengeWorkout(rejected);

    return rejected.stream()
        .map(cw -> toRejectedResponse(cw, votesByWorkout.getOrDefault(cw.getId(), List.of())))
        .toList();
  }

  private RejectedApprovalResponse toRejectedResponse(ChallengeWorkout cw, List<IndoorRunApproval> votes) {
    WorkoutSession ws = cw.getWorkoutSession();
    List<String> rejectorNicknames = votes.stream()
        .filter(v -> Boolean.FALSE.equals(v.getApproved()))
        .map(v -> v.getVoter().getNickname())
        .filter(n -> n != null && !n.isBlank())
        .distinct()
        .toList();

    boolean imported = isImported(ws);
    return new RejectedApprovalResponse(
        cw.getId(),
        ws.getId(),
        cw.getUser().getNickname(),
        ws.getDistanceM(),
        imported ? null : ws.getDurationSec(),
        imported ? null : ws.getImageUrl(),
        imported ? null : IsoTime.format(ws.getStartedAt()),
        rejectorNicknames,
        ws.getWorkoutType().name(),
        ws.getExternalApp());
  }

  /**
   * 가져온 기록은 개인정보처리방침에 적은 카드 항목만 내려준다 — 대기: 닉네임·거리·운동 시간·앱,
   * 반려: 닉네임·거리·앱·반려한 구성원. 시작 시각·페이스(대기)와 시작 시각·운동 시간(반려)은 화면에
   * 쓰지 않는데도 응답에 실리면 구성원이 언제 얼마나 뛰었는지 알 수 있어 비운다. 사진도 방침 항목이 아니다 —
   * 가져온 기록에는 사진을 붙일 수 없지만(WorkoutMutationService) 그 전에 저장된 값이 있을 수 있어 비운다.
   */
  private static boolean isImported(WorkoutSession ws) {
    return ws.getWorkoutType() == WorkoutType.IMPORTED;
  }

  /** 여러 ChallengeWorkout의 투표를 한 번의 쿼리로 조회해 workoutId별로 묶는다(N+1 방지). */
  private Map<Long, List<IndoorRunApproval>> votesByChallengeWorkout(List<ChallengeWorkout> workouts) {
    if (workouts.isEmpty()) return Map.of();
    List<Long> ids = workouts.stream().map(ChallengeWorkout::getId).toList();
    return indoorRunApprovalRepository.findAllByChallengeWorkoutIdIn(ids).stream()
        .collect(Collectors.groupingBy(a -> a.getChallengeWorkout().getId()));
  }
}
