package com.runrace.backend.workout.service;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.service.ChallengeProgressService.ActiveMembership;
import com.runrace.backend.challenge.service.IndoorApprovalService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.Distance;
import com.runrace.backend.common.IsoTime;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.domain.ActivityTargetType;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.shoe.service.ShoeService;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.domain.ExternalSource;
import com.runrace.backend.workout.domain.RoutePoint;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.WorkoutType;
import com.runrace.backend.workout.dto.ImportWorkoutsRequest;
import com.runrace.backend.workout.dto.ImportWorkoutsResponse;
import com.runrace.backend.workout.dto.ImportWorkoutsResponse.Conflict;
import com.runrace.backend.workout.dto.ImportWorkoutsResponse.ConflictWith;
import com.runrace.backend.workout.dto.ImportWorkoutsResponse.Imported;
import com.runrace.backend.workout.dto.ImportWorkoutsResponse.Skipped;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Health Connect에서 읽은 러닝을 운동 기록으로 가져온다(설계 health-sync-design.md A·C·D).
 *
 * <p>요청의 각 항목은 셋 중 하나로 분류된다.
 * <ol>
 *   <li>건너뜀: 이미 가져온 기록(DUPLICATE_EXTERNAL), 값이 잘못된 기록(INVALID_*), 너무 오래된 기록(TOO_OLD)
 *   <li>충돌: 시간이 겹치는 기존 기록이 있다({@link ImportDuplicateRules}). 자동 저장하지 않고
 *       사용자가 "가져온 기록으로 바꾸기"를 고르면 {@code replaceWorkoutIds}로 다시 보낸다.
 *       "둘 다 보관"은 같은 운동을 두 번 세게 되므로 제공하지 않는다.
 *   <li>가져옴: 저장한다.
 * </ol>
 *
 * <p>같은 요청을 다시 보내도 결과가 같다(멱등) — 두 번째에는 모두 DUPLICATE_EXTERNAL로 건너뛴다.
 * 사용자 행 잠금으로 같은 사용자의 동시 요청을 직렬화하고, 부분 유니크 인덱스가 최후 방어선이다.
 *
 * <p>가져온 기록은 개인 기록(누적·잔디·스트릭·주간 목표·크루 월간 보드)에는 실내런처럼 바로 들어가고,
 * 레이스 거리에는 실내런과 같은 구성원 승인을 거쳐 반영된다(그 레이스 기간·참가 이후에 시작한 운동만).
 * 실시간 GPS만 전제로 한 기능(고스트 레이스, 크루 대항전 채점)에는 들어가지 않는다.
 */
@Service
@RequiredArgsConstructor
public class WorkoutImportService {
  /** 한 요청의 최대 항목 수. 30일 백필은 클라이언트가 이 크기로 나눠 보낸다. */
  public static final int MAX_ITEMS = 100;
  private static final int MAX_ROUTE_POINTS = 5_000;
  private static final int MAX_BATCH_ROUTE_POINTS = 20_000;

  /** 이보다 오래 전에 시작한 운동은 가져오지 않는다(백필 30일 + 앱을 한동안 안 연 경우의 여유). */
  static final Duration MAX_AGE = Duration.ofDays(90);

  /**
   * 1km 이상에서 이보다 빠른 평균 페이스(초/km)는 러닝으로 보지 않는다(시속 24km). 사이클 같은
   * 다른 운동이 러닝으로 잘못 기록된 경우를 거른다. 5km 세계기록 페이스(약 151초/km)는 통과한다.
   */
  static final int MIN_PLAUSIBLE_PACE_SEC_PER_KM = 150;
  private static final int PACE_CHECK_MIN_DISTANCE_M = 1_000;

  private static final int MAX_EXTERNAL_LENGTH = 255;
  private static final Pattern PACKAGE_NAME =
      Pattern.compile("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$");

  private final WorkoutSessionRepository workoutSessionRepository;
  private final AppUserRepository appUserRepository;
  private final IndoorApprovalService indoorApprovalService;
  private final ShoeService shoeService;
  private final WorkoutMutationService workoutMutationService;
  private final ActivityHistoryService activityHistoryService;

  /**
   * 가져오기 결과와, 성과 판정에 쓸 이번 요청의 가장 최근 운동(새로 저장한 것이 없으면 null)과
   * 이번 요청이 누적 기록에 더한 순증가분(새로 저장한 기록 − 바꾸기로 지운 기록).
   * 성과 판정은 저장 트랜잭션 밖에서 호출자가 한다(GPS·실내런 저장과 같은 이유).
   */
  public record ImportOutcome(
      ImportWorkoutsResponse response, WorkoutSession latestImported, AchievementService.Added added) {}

  /** 저장하지 않고 분류만 한다 — "가져올 운동 N건" 배너와 목록용. */
  @Transactional(readOnly = true)
  public ImportWorkoutsResponse preview(UUID userId, ImportWorkoutsRequest request) {
    List<ImportWorkoutsRequest.Item> items = requireItems(request);
    return classify(userId, null, null, items, OffsetDateTime.now(), request.includeMissingRoutes()).response();
  }

  /**
   * 고른 항목을 저장한다.
   *
   * <p>GPS·실내런 저장과 달리 {@code WorkoutSavedEvent}를 발행하지 않는다. 그 이벤트는 라이벌과
   * 레이스 동료에게 닉네임·거리를 담은 "방금 뛰었다" 푸시를 보내는데, 라이벌 등록은 상대 쪽 동작만으로
   * 이뤄져 레이스 밖 사람에게도 간다. Health Connect에서 나온 기록은 개인정보처리방침·Play 선언대로
   * 이용자가 참가한 레이스의 구성원 승인 흐름({@link IndoorApprovalService})으로만 다른 사람에게 보인다.
   * 성과 판정·신발 누적·활동 이력은 이벤트가 아니라 직접 호출이라 영향이 없다.
   */
  @Transactional
  public ImportOutcome importWorkouts(AuthPrincipal principal, ImportWorkoutsRequest request) {
    List<ImportWorkoutsRequest.Item> items = requireItems(request);
    // 같은 사용자의 동시 가져오기를 직렬화해 중복 확인과 저장 사이의 경합을 막는다.
    AppUser user = appUserRepository.getRequiredActiveForUpdate(principal.userId());
    return classify(principal.userId(), principal, user, items, OffsetDateTime.now(), false);
  }

  private static List<ImportWorkoutsRequest.Item> requireItems(ImportWorkoutsRequest request) {
    if (request == null || request.items() == null || request.items().isEmpty()) {
      throw ApiException.badRequest("items_empty");
    }
    if (request.items().size() > MAX_ITEMS) {
      throw ApiException.badRequest("too_many_items");
    }
    long points = request.items().stream().filter(Objects::nonNull)
        .map(ImportWorkoutsRequest.Item::path).filter(Objects::nonNull)
        .mapToLong(path -> path.isArray() ? path.size() : 0).sum();
    if (points > MAX_BATCH_ROUTE_POINTS) throw ApiException.badRequest("path_too_large");
    return request.items();
  }

  /**
   * 항목을 요청 순서대로 분류한다. {@code principal}이 null이면 미리보기(저장 안 함)다.
   *
   * <p>같은 요청 안의 항목끼리도 중복·충돌을 본다(예: 삼성헬스와 Strava가 같은 러닝을 각각
   * Health Connect에 쓴 경우). 저장 모드에서는 앞서 저장한 항목이 기존 기록 목록에 더해져 잡히고,
   * 미리보기에서는 앞서 "가져올 수 있음"으로 분류한 항목을 메모리에서 함께 비교한다.
   *
   * <p>사용자 행을 잠근 채 최대 {@link #MAX_ITEMS}건을 처리하므로 항목마다 조회하지 않는다. 기존 기록
   * (외부 키·충돌 후보)은 요청 전체 범위로 한 번씩 읽어 두고({@link KnownRecords}) 요청 도중의 저장·삭제를
   * 메모리에 반영한다. 진행 중 레이스·활성 신발은 첫 저장 때 한 번 푼다({@link SaveSideEffects}).
   * 결과는 항목마다 조회하던 때와 같다.
   */
  private ImportOutcome classify(
      UUID userId, AuthPrincipal principal, AppUser user,
      List<ImportWorkoutsRequest.Item> items, OffsetDateTime now, boolean includeMissingRoutes) {
    boolean save = principal != null;
    List<Imported> imported = new ArrayList<>();
    List<Skipped> skipped = new ArrayList<>();
    List<Conflict> conflicts = new ArrayList<>();
    Set<String> seenKeys = new HashSet<>();
    List<ParsedItem> acceptedInPreview = new ArrayList<>();
    WorkoutSession latest = null;
    long addedDistanceM = 0;
    long addedRuns = 0;

    // 검증은 조회가 필요 없어 먼저 모두 한다 — 아래 일괄 조회의 범위(외부 ID·시간 구간)를 정하려고.
    List<Parsed> parsedItems = parseAll(items, now);
    KnownRecords known = KnownRecords.load(workoutSessionRepository, userId,
        parsedItems.stream().map(Parsed::item).filter(Objects::nonNull).toList());
    SaveSideEffects sideEffects = save ? new SaveSideEffects(userId, parsedItems.stream()
        .map(Parsed::item)
        .filter(Objects::nonNull)
        .flatMap(item -> item.replaceWorkoutIds().stream())
        .distinct()
        .toList()) : null;

    for (Parsed parsed : parsedItems) {
      if (parsed.item() == null) {
        skipped.add(parsed.skip());
        continue;
      }
      ParsedItem item = parsed.item();

      String key = externalKey(item.externalApp(), item.externalId());
      Long existingId = known.externalKeys.get(key);
      boolean firstOccurrence = seenKeys.add(key);
      if (!firstOccurrence || existingId != null) {
        if (save && existingId != null && item.route() != null && item.replaceWorkoutIds().isEmpty()
            && workoutSessionRepository.addImportedRoute(userId, existingId, item.route()) == 1) {
          imported.add(new Imported(item.externalApp(), item.externalId(), existingId));
          continue;
        }
        String reason = firstOccurrence && includeMissingRoutes && known.missingRoutes.contains(key)
            ? "ROUTE_BACKFILL" : "DUPLICATE_EXTERNAL";
        skipped.add(new Skipped(item.externalApp(), item.externalId(), reason));
        continue;
      }

      List<Overlap> overlaps = findOverlaps(known, item, save ? List.of() : acceptedInPreview);
      if (!overlaps.isEmpty() && !replacementMatches(item, overlaps)) {
        conflicts.add(toConflict(item, overlaps));
        continue;
      }

      if (!save) {
        imported.add(new Imported(item.externalApp(), item.externalId(), null));
        acceptedInPreview.add(item);
        continue;
      }

      WorkoutSession saved = saveImported(user, item, now);
      known.add(saved);
      // 사용자가 "가져온 기록으로 바꾸기"를 고른 경우 — 기존 기록을 일반 삭제와 똑같이 지운다(레이스 반영
      // 거리 차감 포함). 같은 트랜잭션이라 같은 운동이 두 번 남지 않는다. 그 기록이 세운 개인 기록은
      // 지우지 않고 방금 저장한 기록으로 옮긴다. 개인 기록 판정에는 직접 GPS 기록만 사용한다.
      // 지우기 전에 진행 중 레이스를 먼저 풀어 그 행들을 id 순으로 잠가 둔다 — 삭제의 거리 차감은
      // 지운 기록이 반영된 레이스만 잠가, 먼저 돌면 잠금 순서 계약(교착 방지)을 벗어난다.
      if (!overlaps.isEmpty()) sideEffects.activeRaces();
      for (Overlap overlap : overlaps) {
        workoutMutationService.replaceWith(principal, overlap.recordId(), saved.getId());
        known.remove(overlap.recordId());
        addedDistanceM -= overlap.distanceM();
        addedRuns--;
      }
      if (!overlaps.isEmpty()) sideEffects.afterDelete();
      // 레이스 반영(승인 대기)은 바꾸기로 기존 기록을 지운 뒤에 만든다 — 지운 기록으로 끝났던 완주가
      // 풀린 레이스에도 대체 기록이 들어가게(지우기 전에 만들면 그 레이스는 완주라 건너뛴다).
      indoorApprovalService.createPendingImportApprovals(
          userId, saved, item.distanceM(), sideEffects.activeRaces(), sideEffects.approvalRequests());
      // 신발은 등록 이후에 뛴 운동만 귀속한다. 바꾸기로 기존 기록을 지운 뒤에 귀속한다 — 지우기 전에 하면
      // 지울 기록이 아직 신발 누적 거리에 들어 있어, 실제로는 못 미친 교체 목표 알림이 나갈 수 있다.
      sideEffects.shoe().attribute(saved);
      addedDistanceM += saved.getDistanceM();
      addedRuns++;
      imported.add(new Imported(item.externalApp(), item.externalId(), saved.getId()));
      if (latest == null || saved.getStartedAt().isAfter(latest.getStartedAt())) {
        latest = saved;
      }
    }
    // 레이스 승인 요청 푸시는 저장을 다 마친 뒤 레이스당 한 번 — 같은 트랜잭션이라 커밋 뒤에만 간다.
    if (sideEffects != null) sideEffects.publishApprovalRequests();
    return new ImportOutcome(
        new ImportWorkoutsResponse(imported, skipped, conflicts, List.of()), latest,
        new AchievementService.Added(addedDistanceM, addedRuns));
  }

  private WorkoutSession saveImported(
      AppUser user, ParsedItem item, OffsetDateTime now) {
    UUID userId = user.getId();
    WorkoutSession saved = workoutSessionRepository.save(WorkoutSession.builder()
        .user(user)
        .workoutType(WorkoutType.IMPORTED)
        .externalSource(ExternalSource.HEALTH_CONNECT)
        .externalApp(item.externalApp())
        .externalId(item.externalId())
        .importedAt(now)
        .startedAt(item.startedAt())
        .startedAtLocal(WorkoutInputValidation.resolveStartedAtLocal(
            item.startedAtLocal(), item.startedAt()))
        .endedAt(item.endedAt())
        .durationSec(item.durationSec())
        .distanceM(item.distanceM())
        .calories(item.calories())
        .avgPaceSecPerKm(WorkoutInputValidation.avgPaceSecPerKm(item.distanceM(), item.durationSec()))
        .pathJson("[]")
        .createdAt(now)
        .build());
    if (item.route() != null) workoutSessionRepository.addImportedRoute(userId, saved.getId(), item.route());

    activityHistoryService.recordSelf(
        userId,
        ActivityAction.WORKOUT_IMPORTED,
        ActivityTargetType.WORKOUT,
        saved.getId(),
        Map.of(
            "distanceM", item.distanceM(),
            "durationSec", item.durationSec()));
    return saved;
  }

  /**
   * 저장 모드에서 요청 한 번 동안 재사용하는 부수효과 대상 — 진행 중 레이스(잠금·멤버 로드·1인 레이스
   * 정리)와 활성 신발. 항목마다 풀지 않고 첫 저장 때 한 번 푼다(아무것도 저장하지 않으면 풀지 않는다).
   * 레이스 승인 요청도 여기 모았다가 저장이 끝나면 레이스당 한 번 보낸다.
   *
   * <p>기존 기록을 지우면(바꾸기) 그 기록의 레이스 거리 차감으로 끝났던 완주가 풀리거나 신발 누적
   * 거리가 줄 수 있어 다음에 필요할 때(그 항목의 승인 대기부터) 다시 푼다. 그 밖에 요청 도중 바뀔
   * 수 있는 완주·종료는 {@link IndoorApprovalService#createPendingImportApprovals}가 항목마다 거른다.
   */
  private final class SaveSideEffects {
    private final UUID userId;
    private final List<Long> replacementWorkoutIds;
    private boolean replacementRacesLocked;
    private List<ActiveMembership> activeRaces;
    private ShoeService.ImportShoeAttribution shoe;
    /** 바꾸기({@link #afterDelete})로 진행 중 레이스를 다시 풀어도 비우지 않는다 — 이미 만든 승인 대기의 몫이다. */
    private final IndoorApprovalService.ImportApprovalRequests approvalRequests =
        new IndoorApprovalService.ImportApprovalRequests();
    private boolean approvalRequestsUsed;

    SaveSideEffects(UUID userId, List<Long> replacementWorkoutIds) {
      this.userId = userId;
      this.replacementWorkoutIds = replacementWorkoutIds;
    }

    List<ActiveMembership> activeRaces() {
      if (activeRaces == null) {
        if (!replacementWorkoutIds.isEmpty() && !replacementRacesLocked) {
          indoorApprovalService.lockRacesForImportReplacement(userId, replacementWorkoutIds);
          replacementRacesLocked = true;
        }
        activeRaces = indoorApprovalService.activeRacesForImport(userId, OffsetDateTime.now());
      }
      return activeRaces;
    }

    ShoeService.ImportShoeAttribution shoe() {
      if (shoe == null) shoe = shoeService.startImportAttribution(userId);
      return shoe;
    }

    IndoorApprovalService.ImportApprovalRequests approvalRequests() {
      approvalRequestsUsed = true;
      return approvalRequests;
    }

    /** 아무것도 저장하지 않았으면 승인 서비스를 부르지 않는다(레이스를 풀지 않는 것과 같다). */
    void publishApprovalRequests() {
      if (approvalRequestsUsed) {
        indoorApprovalService.publishImportApprovalRequests(userId, approvalRequests);
      }
    }

    void afterDelete() {
      activeRaces = null;
      if (shoe != null) shoe.recount();
    }
  }

  // ── 기존 기록 ─────────────────────────────────────────────────────────────

  private static String externalKey(String externalApp, String externalId) {
    return externalApp + "\n" + externalId;
  }

  /** 충돌 후보 한 건 — {@link WorkoutSessionRepository#findOverlapCandidates}의 행, 방금 저장한 기록, 또는 미리보기에서 앞서 받아들인 항목(ID 없음). */
  private record Candidate(
      Long id, OffsetDateTime startedAt, OffsetDateTime endedAt, int distanceM, WorkoutType workoutType) {}

  /** 충돌 후보 조회 구간 — 같은 운동 판정의 허용 오차만큼 넓힌다. 실제 판정은 규칙 클래스가 한다. */
  private record CandidateWindow(OffsetDateTime startedFrom, OffsetDateTime from, OffsetDateTime to) {
    static CandidateWindow of(ParsedItem item) {
      OffsetDateTime from = item.startedAt().minus(ImportDuplicateRules.TIME_TOLERANCE).minusSeconds(1);
      OffsetDateTime to = item.endedAt().plus(ImportDuplicateRules.TIME_TOLERANCE).plusSeconds(1);
      // 운동 길이에 상한이 있으므로 from − 최대 운동 시간보다 먼저 시작한 운동은 [from, to)에 닿을 수 없다.
      return new CandidateWindow(from.minusSeconds(Distance.MAX_DURATION_SEC), from, to);
    }

    /** 두 구간을 모두 덮는 구간. */
    CandidateWindow span(CandidateWindow other) {
      return new CandidateWindow(
          startedFrom.isBefore(other.startedFrom) ? startedFrom : other.startedFrom,
          from.isBefore(other.from) ? from : other.from,
          to.isAfter(other.to) ? to : other.to);
    }

    /** findOverlapCandidates의 조건과 같다: startedFrom ≤ 시작 < to 그리고 종료 > from. */
    boolean contains(Candidate c) {
      return !c.startedAt().isBefore(startedFrom)
          && c.startedAt().isBefore(to)
          && c.endedAt().isAfter(from);
    }
  }

  /**
   * 이 요청이 비교할 사용자의 기존 기록 — 외부 키와 충돌 후보를 요청 전체 범위로 한 번씩만 조회한다.
   * 저장 모드에서는 요청 도중 저장한 기록을 더하고({@link #add}) 바꾸기로 지운 기록을 빼서({@link #remove}),
   * 항목마다 DB를 다시 조회하던 때와 같은 상태를 유지한다.
   */
  private static final class KnownRecords {
    /** 외부 키(앱 + ID) → 기록 ID. */
    private final Map<String, Long> externalKeys = new HashMap<>();
    private final Set<String> missingRoutes = new HashSet<>();
    private final List<Candidate> candidates = new ArrayList<>();

    static KnownRecords load(
        WorkoutSessionRepository repository, UUID userId, List<ParsedItem> items) {
      KnownRecords known = new KnownRecords();
      if (items.isEmpty()) return known;

      Set<String> externalIds = new HashSet<>();
      for (ParsedItem item : items) externalIds.add(item.externalId());
      for (var row : repository.findExternalKeys(userId, externalIds)) {
        String key = externalKey(row.getExternalApp(), row.getExternalId());
        known.externalKeys.put(key, row.getId());
        if (row.getNeedsRoute()) known.missingRoutes.add(key);
      }

      // 항목별 조회 구간을 모두 덮는 한 구간 — 각 항목의 후보는 이 결과 안에 모두 있다.
      CandidateWindow all = items.stream().map(CandidateWindow::of)
          .reduce(CandidateWindow::span).orElseThrow();
      for (var c : repository.findOverlapCandidates(userId, all.startedFrom(), all.from(), all.to())) {
        known.candidates.add(new Candidate(
            c.getId(), c.getStartedAt(), c.getEndedAt(), c.getDistanceM(), c.getWorkoutType()));
      }
      return known;
    }

    /** 이 구간의 충돌 후보 — 조회와 같은 순서(시작 시각순). */
    List<Candidate> candidatesIn(CandidateWindow window) {
      return candidates.stream()
          .filter(window::contains)
          .sorted(Comparator.comparing((Candidate c) -> c.startedAt().toInstant())
              .thenComparing(Candidate::id))
          .toList();
    }

    /** 요청 도중 저장한 기록 — 다음 항목이 조회로 보던 것과 같게 더한다. */
    void add(WorkoutSession saved) {
      candidates.add(new Candidate(saved.getId(), saved.getStartedAt(), saved.getEndedAt(),
          saved.getDistanceM(), saved.getWorkoutType()));
      externalKeys.put(externalKey(saved.getExternalApp(), saved.getExternalId()), saved.getId());
    }

    /** 바꾸기로 지운 기록 — 다음 항목의 중복·충돌 비교에서 뺀다. */
    void remove(Long recordId) {
      candidates.removeIf(c -> c.id().equals(recordId));
      externalKeys.values().removeIf(recordId::equals);
    }
  }

  // ── 충돌 판정 ─────────────────────────────────────────────────────────────

  private record Overlap(
      Long recordId, String reason, String workoutType,
      OffsetDateTime startedAt, OffsetDateTime endedAt, int distanceM) {}

  /**
   * 저장된 기록과, 미리보기에서 앞서 "가져올 수 있음"으로 분류한 같은 요청의 항목(기록 ID 없음) 중
   * 이 항목과 겹치는 것.
   */
  private static List<Overlap> findOverlaps(
      KnownRecords known, ParsedItem item, List<ParsedItem> acceptedInBatch) {
    List<Candidate> candidates = new ArrayList<>(known.candidatesIn(CandidateWindow.of(item)));
    for (ParsedItem other : acceptedInBatch) {
      candidates.add(new Candidate(
          null, other.startedAt(), other.endedAt(), other.distanceM(), WorkoutType.IMPORTED));
    }
    List<Overlap> out = new ArrayList<>();
    for (Candidate c : candidates) {
      ImportDuplicateRules.Verdict verdict = ImportDuplicateRules.judge(
          item.startedAt(), item.endedAt(), item.distanceM(),
          c.startedAt(), c.endedAt(), c.distanceM());
      if (verdict != ImportDuplicateRules.Verdict.NONE) {
        out.add(new Overlap(c.id(), verdict.name(), c.workoutType().name(),
            c.startedAt(), c.endedAt(), c.distanceM()));
      }
    }
    return out;
  }

  /**
   * "가져온 기록으로 바꾸기" 요청이 지금의 충돌 상대와 정확히 같은지. 미리보기 이후 상황이 바뀌었으면
   * (다른 기록이 새로 겹치거나 대상이 이미 지워짐) 다시 충돌로 돌려 사용자가 확인하게 한다.
   * 같은 요청 안의 다른 항목과 겹치는 경우(기록 ID 없음)는 바꿀 수 없다.
   */
  private static boolean replacementMatches(ParsedItem item, List<Overlap> overlaps) {
    if (item.replaceWorkoutIds().isEmpty()) return false;
    Set<Long> current = new HashSet<>();
    for (Overlap o : overlaps) {
      if (o.recordId() == null) return false;
      current.add(o.recordId());
    }
    return current.equals(item.replaceWorkoutIds());
  }

  private static Conflict toConflict(ParsedItem item, List<Overlap> overlaps) {
    // 하나라도 "같은 운동"이면 그 이유를 대표로 — 사용자에게 더 분명한 안내다.
    String reason = overlaps.stream().anyMatch(o -> o.reason().equals("SAME_WORKOUT"))
        ? "SAME_WORKOUT"
        : "TIME_OVERLAP";
    List<ConflictWith> with = overlaps.stream()
        .map(o -> new ConflictWith(
            o.recordId(), o.workoutType(),
            IsoTime.format(o.startedAt()), IsoTime.format(o.endedAt()), o.distanceM()))
        .toList();
    return new Conflict(item.externalApp(), item.externalId(), reason, with);
  }

  // ── 입력 검증 ─────────────────────────────────────────────────────────────

  record ParsedItem(
      String externalId,
      String externalApp,
      OffsetDateTime startedAt,
      String startedAtLocal,
      OffsetDateTime endedAt,
      int durationSec,
      int distanceM,
      int calories,
      Set<Long> replaceWorkoutIds,
      String route) {}

  /** 항목 하나의 검증 결과 — {@code item}이 null이면 {@code skip}이 건너뛴 이유다. */
  private record Parsed(ParsedItem item, Skipped skip) {}

  /** 요청 순서대로 모든 항목을 검증한다. 잘못된 항목은 그 항목만 건너뛴다. */
  private static List<Parsed> parseAll(List<ImportWorkoutsRequest.Item> items, OffsetDateTime now) {
    List<Parsed> out = new ArrayList<>(items.size());
    for (ImportWorkoutsRequest.Item raw : items) {
      if (raw == null) {
        out.add(new Parsed(null, new Skipped(null, null, "INVALID_ITEM")));
        continue;
      }
      try {
        out.add(new Parsed(parse(raw, now), null));
      } catch (InvalidItem e) {
        out.add(new Parsed(null, new Skipped(raw.externalApp(), raw.externalId(), e.reason)));
      }
    }
    return out;
  }

  /** 항목 하나가 잘못됐을 때 — 요청 전체를 실패시키지 않고 그 항목만 건너뛴다. */
  static final class InvalidItem extends Exception {
    final String reason;

    InvalidItem(String reason) {
      super(reason, null, false, false);
      this.reason = reason;
    }
  }

  static ParsedItem parse(ImportWorkoutsRequest.Item raw, OffsetDateTime now) throws InvalidItem {
    String externalId = raw.externalId();
    if (externalId == null || externalId.isBlank() || externalId.length() > MAX_EXTERNAL_LENGTH
        || externalId.chars().anyMatch(Character::isISOControl)) {
      throw new InvalidItem("INVALID_EXTERNAL_ID");
    }
    String externalApp = raw.externalApp();
    if (externalApp == null || externalApp.length() > MAX_EXTERNAL_LENGTH
        || !PACKAGE_NAME.matcher(externalApp).matches()) {
      throw new InvalidItem("INVALID_EXTERNAL_APP");
    }

    OffsetDateTime startedAt = parseTime(raw.startedAt());
    OffsetDateTime endedAt = parseTime(raw.endedAt());
    if (!endedAt.isAfter(startedAt)) throw new InvalidItem("INVALID_TIME_RANGE");
    if (endedAt.isAfter(now.plus(WorkoutInputValidation.FUTURE_SKEW))) throw new InvalidItem("INVALID_FUTURE");
    if (startedAt.isBefore(now.minus(MAX_AGE))) throw new InvalidItem("TOO_OLD");

    long wallClockSec = Duration.between(startedAt, endedAt).getSeconds();
    int durationSec = raw.durationSec() != null ? raw.durationSec() : (int) Math.min(wallClockSec, Integer.MAX_VALUE);
    if (durationSec < 1 || durationSec > Distance.MAX_DURATION_SEC
        || durationSec > wallClockSec + WorkoutInputValidation.TIME_CONSISTENCY_TOLERANCE_SEC) {
      throw new InvalidItem("INVALID_DURATION");
    }

    Integer distance = raw.distanceM();
    if (distance == null || distance <= 0 || distance > Distance.MAX_DISTANCE_M) {
      throw new InvalidItem("INVALID_DISTANCE");
    }
    if (distance >= PACE_CHECK_MIN_DISTANCE_M
        && (long) durationSec * 1000 < (long) MIN_PLAUSIBLE_PACE_SEC_PER_KM * distance) {
      throw new InvalidItem("INVALID_PACE");
    }

    int calories;
    if (raw.calories() == null) {
      calories = WorkoutInputValidation.estimateCalories(distance);
    } else if (raw.calories() < 0 || raw.calories() > WorkoutInputValidation.MAX_CALORIES) {
      throw new InvalidItem("INVALID_CALORIES");
    } else {
      calories = raw.calories();
    }

    Set<Long> replace = new HashSet<>();
    if (raw.replaceWorkoutIds() != null) {
      for (Long id : raw.replaceWorkoutIds()) {
        if (id == null || id <= 0) throw new InvalidItem("INVALID_REPLACE");
        replace.add(id);
      }
    }

    return new ParsedItem(externalId, externalApp, startedAt, raw.startedAtLocal(), endedAt,
        durationSec, distance, calories, Set.copyOf(replace), route(raw.path(), wallClockSec));
  }

  private static String route(tools.jackson.databind.JsonNode path, long wallClockSec) throws InvalidItem {
    if (path == null || path.isNull()) return null;
    if (!path.isArray() || path.size() < 2 || path.size() > MAX_ROUTE_POINTS) {
      throw new InvalidItem("INVALID_PATH");
    }
    StringBuilder json = new StringBuilder("[");
    long previous = -1;
    RoutePoint previousPoint = null;
    boolean moves = false;
    for (var point : path) {
      if (!point.isObject() || !point.path("lat").isNumber() || !point.path("lng").isNumber()
          || !point.path("t").isIntegralNumber() || !point.path("t").canConvertToLong()
          || point.has("breakBefore") && !point.path("breakBefore").isBoolean()) {
        throw new InvalidItem("INVALID_PATH");
      }
      double lat = point.path("lat").asDouble();
      double lng = point.path("lng").asDouble();
      long time = point.path("t").asLong();
      if (!RoutePoint.validCoordinates(lat, lng) || !RoutePoint.validTime(time)
          || time <= previous || time > wallClockSec * 1000L + 999) throw new InvalidItem("INVALID_PATH");
      var current = new RoutePoint(lat, lng, time, point.path("breakBefore").asBoolean());
      if (!moves && previousPoint != null && !current.breakBefore()) {
        double distance = previousPoint.distanceTo(current);
        moves = distance > 0 && distance <= RoutePoint.GAP_METERS && distance <= (time - previous) * 0.012;
      }
      if (previous >= 0) json.append(',');
      json.append("{\"lat\":").append(lat).append(",\"lng\":").append(lng).append(",\"t\":").append(time);
      if (point.path("breakBefore").asBoolean()) json.append(",\"breakBefore\":true");
      json.append('}');
      previous = time;
      previousPoint = current;
    }
    if (!moves) throw new InvalidItem("INVALID_PATH");
    return json.append(']').toString();
  }

  private static OffsetDateTime parseTime(String value) throws InvalidItem {
    if (value == null || value.isBlank()) throw new InvalidItem("INVALID_TIME_RANGE");
    try {
      return OffsetDateTime.parse(value);
    } catch (DateTimeParseException e) {
      throw new InvalidItem("INVALID_TIME_RANGE");
    }
  }
}
