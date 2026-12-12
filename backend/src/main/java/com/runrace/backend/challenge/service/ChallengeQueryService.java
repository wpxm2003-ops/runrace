package com.runrace.backend.challenge.service;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.ChallengeMember;
import com.runrace.backend.challenge.dto.ChallengeWorkoutCursor;
import com.runrace.backend.challenge.dto.ChallengeWorkoutListItem;
import com.runrace.backend.challenge.dto.ChallengeWorkoutPage;
import com.runrace.backend.challenge.dto.HeadToHeadRow;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengePrizeRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.challenge.repository.ChallengeWorkoutRepository;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.SupportedLanguages;
import com.runrace.backend.crew.domain.Crew;
import com.runrace.backend.crew.repository.CrewMemberRepository;
import com.runrace.backend.crew.repository.CrewRepository;
import com.runrace.backend.rival.repository.RivalRepository;
import com.runrace.backend.workout.domain.WorkoutType;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Slice;
import org.springframework.data.domain.SliceImpl;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 레이스 목록·상세·통계 조회를 변경 명령과 분리한다. */
@Service
@RequiredArgsConstructor
public class ChallengeQueryService {
  private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

  private final ChallengeRepository challengeRepository;
  private final ChallengeMemberRepository challengeMemberRepository;
  private final ChallengePrizeRepository challengePrizeRepository;
  private final ChallengeWorkoutRepository challengeWorkoutRepository;
  private final RivalRepository rivalRepository;
  private final CrewMemberRepository crewMemberRepository;
  private final CrewRepository crewRepository;

  @Transactional(readOnly = true)
  public Slice<Challenge> listCrewRacesPage(UUID userId, String phase, int page, int size) {
    PageRequest pageable = PageRequest.of(page, size);
    return crewMemberRepository.findByUserId(userId)
        .map(m -> challengeRepository.findCrewPage(
            m.getCrew().getId(), normalizePhase(phase), OffsetDateTime.now(), pageable))
        .orElseGet(() -> new SliceImpl<>(List.of(), pageable, false));
  }

  @Transactional(readOnly = true)
  public Slice<Challenge> listPublicPage(String lang, String phase, int page, int size) {
    String langFilter = SupportedLanguages.isSupported(lang) ? lang : null;
    return challengeRepository.findPublicPage(
        langFilter, normalizePhase(phase), OffsetDateTime.now(), PageRequest.of(page, size));
  }

  @Transactional(readOnly = true)
  public Set<Long> memberChallengeIds(UUID userId, List<Long> challengeIds) {
    if (challengeIds.isEmpty()) return Set.of();
    return Set.copyOf(challengeMemberRepository.findMemberChallengeIds(userId, challengeIds));
  }

  @Transactional(readOnly = true)
  public Slice<Challenge> listMinePage(UUID userId, String phase, int page, int size) {
    return challengeRepository.findMinePage(
        userId, normalizePhase(phase), OffsetDateTime.now(), PageRequest.of(page, size));
  }

  @Transactional(readOnly = true)
  public long countActiveRoomsForCreator(AuthPrincipal principal) {
    return challengeRepository.countActiveByCreator(principal.userId(), OffsetDateTime.now());
  }

  @Transactional(readOnly = true)
  public ChallengeDetailView getDetail(Optional<UUID> currentUserId, Long id) {
    Challenge challenge = requireChallenge(id);
    List<ChallengeMember> members = challengeMemberRepository.findAllForChallenge(id);
    OffsetDateTime now = OffsetDateTime.now();
    UUID userId = currentUserId.orElse(null);
    boolean isMember = userId != null
        && members.stream().anyMatch(m -> m.getUser().getId().equals(userId));
    boolean isOwner = challenge.isOwner(userId);
    Set<UUID> rivalUserIds =
        userId == null ? Set.of() : new HashSet<>(rivalRepository.findRivalUserIds(userId));
    String crewName = challenge.getCrewId() == null
        ? null
        : crewRepository.findById(challenge.getCrewId()).map(Crew::getName).orElse(null);
    boolean crewInsider = challenge.getCrewId() == null
        || (userId != null
            && crewMemberRepository.findByCrewIdAndUserId(challenge.getCrewId(), userId).isPresent());

    return new ChallengeDetailView(
        challenge, members, userId, isMember, isOwner,
        ChallengeService.hasStarted(challenge, now), ChallengeService.isEnded(challenge, now),
        members.size(), rivalUserIds, crewName, crewInsider);
  }

  @Transactional(readOnly = true)
  public List<HeadToHeadRow> headToHead(UUID meId, Long challengeId) {
    Set<UUID> rivalIds = new HashSet<>(rivalRepository.findRivalUserIds(meId));
    if (rivalIds.isEmpty()) return List.of();
    List<UUID> rivalParticipants =
        challengeMemberRepository.findParticipantIdsIn(challengeId, new ArrayList<>(rivalIds));
    if (rivalParticipants.isEmpty()) return List.of();
    Map<UUID, int[]> agg = challengeMemberRepository.headToHeadRecord(meId, rivalParticipants);
    return rivalParticipants.stream()
        .map(uid -> {
          int[] wl = agg.getOrDefault(uid, new int[] {0, 0});
          return new HeadToHeadRow(uid, wl[0], wl[1]);
        })
        .toList();
  }

  @Transactional(readOnly = true)
  public Map<Long, Long> batchMemberCounts(List<Long> challengeIds) {
    return challengeIds.isEmpty()
        ? Map.of()
        : challengeMemberRepository.memberCountsByChallengeId(challengeIds);
  }

  @Transactional(readOnly = true)
  public Set<Long> prizeChallengeIds(List<Long> challengeIds) {
    return challengeIds.isEmpty()
        ? Set.of()
        : Set.copyOf(challengePrizeRepository.findChallengeIdsWithPrize(challengeIds));
  }

  /**
   * 레이스 반영 운동 목록(공개). Health Connect에서 가져온 기록(IMPORTED)은 보는 사람과 관계없이
   * (구성원 포함) 빼서, 개별 기록이 목록·캐시 어디에도 나가지 않게 한다. 가져온 기록은 레이스
   * 누적 거리·순위(구성원 진행 값에서 계산 — 이 목록과 무관)와 구성원 전용 승인 카드로만 반영된다.
   */
  @Transactional(readOnly = true)
  public List<ChallengeWorkoutListItem> listWorkouts(Long challengeId) {
    requireChallenge(challengeId);
    // 쿼리가 이미 IMPORTED를 뺀다. 그래도 한 번 더 거른다 — 개인정보처리방침이 걸린 노출이라 쿼리가
    // 바뀌거나 다른 조회로 갈아 끼워져도 공개 목록에 가져온 기록이 새지 않게 하는 이중 방어다.
    return challengeWorkoutRepository.findApprovedNonImportedWorkoutListItems(challengeId).stream()
        .filter(ChallengeQueryService::isPublicWorkout)
        .toList();
  }

  @Transactional(readOnly = true)
  public ChallengeWorkoutPage listWorkoutPage(Long challengeId, int size, String position) {
    requireChallenge(challengeId);
    if (size < 1 || size > 50) {
      throw ApiException.badRequest("invalid_workout_page_size");
    }
    var cursor = position == null ? null : ChallengeWorkoutCursor.decode(challengeId, position);
    var rows = challengeWorkoutRepository.findApprovedNonImportedWorkoutPage(challengeId, cursor, size + 1);
    String nextCursor = rows.size() > size ? rows.get(size - 1).cursor().encode(challengeId) : null;
    var items = rows.stream().limit(size).map(ChallengeWorkoutRepository.WorkoutListRow::item)
        .filter(ChallengeQueryService::isPublicWorkout)
        .toList();
    return new ChallengeWorkoutPage(items, nextCursor);
  }

  private static boolean isPublicWorkout(ChallengeWorkoutListItem item) {
    return !WorkoutType.IMPORTED.name().equals(item.workoutType());
  }

  public BigDecimal progressPercent(BigDecimal km, Challenge challenge) {
    if (challenge.getGoalKm() == null || challenge.getGoalKm().signum() <= 0) {
      return BigDecimal.ZERO;
    }
    return km.multiply(HUNDRED)
        .divide(challenge.getGoalKm(), 1, RoundingMode.HALF_UP)
        .min(HUNDRED);
  }

  private Challenge requireChallenge(Long id) {
    return challengeRepository.findByIdWithDetails(id)
        .orElseThrow(() -> ApiException.notFound("challenge_not_found"));
  }

  private static String normalizePhase(String phase) {
    return ("active".equals(phase) || "scheduled".equals(phase)
            || "in_progress".equals(phase) || "ended".equals(phase))
        ? phase
        : "all";
  }

  public record ChallengeDetailView(
      Challenge challenge,
      List<ChallengeMember> members,
      UUID currentUserId,
      boolean isMember,
      boolean isOwner,
      boolean hasStarted,
      boolean hasEnded,
      int memberCount,
      Set<UUID> rivalUserIds,
      String crewName,
      /** 크루 레이스면 그 크루 멤버인지, 일반 레이스면 항상 true. 참가 버튼·라이브 공개 기준. */
      boolean crewInsider) {

    /**
     * 라이브(잠정) 진행률을 이 조회자에게 보여줘도 되는지 — 표시 여부를 가르는 단일 판정.
     *
     * <p>셋 다 만족해야 한다.
     * <ul>
     *   <li>인증: 비인증 조회자에게는 개인 식별 가능한 실시간 신호를 절대 내보내지 않는다.
     *   <li>미종료: 끝난 레이스는 확정값만 보여야 한다. final_rank는 확정값 기준으로 매겨지므로
     *       종료 화면에서 라이브를 접으면 순서·메달·추격 문구가 확정 순위와 어긋난다
     *       (종료 확정 경로는 live_km을 지우지 않아 15분간 남는다).
     *   <li>내부자: 크루 레이스 상세는 크루 밖 로그인 사용자도 조회할 수 있다. 인증만으로 열면
     *       크루 공유를 기본 허용한 근거인 "이미 서로 아는 폐쇄 로스터"가 성립하지 않는다.
     *       크루를 나간 뒤에도 그 레이스를 뛰는 참가자는 isMember로 함께 통과시킨다.
     * </ul>
     *
     * <p>컨트롤러 인라인 조건이 아니라 여기 둔 이유: 이 판정이 프라이버시 경계라 단위 테스트로
     * 잠글 수 있어야 한다. 조건 하나가 조용히 빠져도 컨트롤러 테스트가 없어 아무도 못 잡는다.
     */
    public boolean mayFoldLive(boolean authenticated) {
      return authenticated && !hasEnded && (crewInsider || isMember);
    }
  }
}
