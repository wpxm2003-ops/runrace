package com.runrace.backend.workout.service;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.service.IndoorApprovalService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.Distance;
import com.runrace.backend.common.IsoTime;
import com.runrace.backend.event.WorkoutEvents;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.domain.ActivityTargetType;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.shoe.service.ShoeService;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.domain.ExternalSource;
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
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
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

  /** 이보다 오래 전에 시작한 운동은 가져오지 않는다(백필 30일 + 앱을 한동안 안 연 경우의 여유). */
  static final Duration MAX_AGE = Duration.ofDays(90);

  /** 시계 오차 허용 — 기기 시계가 조금 빨라도 방금 끝난 운동을 받는다. */
  private static final Duration FUTURE_SKEW = Duration.ofMinutes(10);

  /** 이 안에 끝난 운동이면 라이벌·레이스 동료에게 "방금 뛰었다" 알림을 보낸다. 지난 운동은 알리지 않는다. */
  static final Duration FRESH_WORKOUT_WINDOW = Duration.ofHours(6);

  /** 운동 시간과 시작~종료 구간의 허용 차이(초). GPS 저장 검증과 같다. */
  private static final int TIME_CONSISTENCY_TOLERANCE_SEC = 5;

  /**
   * 1km 이상에서 이보다 빠른 평균 페이스(초/km)는 러닝으로 보지 않는다(시속 24km). 사이클 같은
   * 다른 운동이 러닝으로 잘못 기록된 경우를 거른다. 5km 세계기록 페이스(약 151초/km)는 통과한다.
   */
  static final int MIN_PLAUSIBLE_PACE_SEC_PER_KM = 150;
  private static final int PACE_CHECK_MIN_DISTANCE_M = 1_000;

  private static final int MAX_CALORIES = 100_000;
  private static final int KCAL_PER_KM = 65;
  private static final int MAX_EXTERNAL_LENGTH = 255;
  private static final Pattern PACKAGE_NAME =
      Pattern.compile("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$");

  private final WorkoutSessionRepository workoutSessionRepository;
  private final AppUserRepository appUserRepository;
  private final IndoorApprovalService indoorApprovalService;
  private final ShoeService shoeService;
  private final WorkoutMutationService workoutMutationService;
  private final ActivityHistoryService activityHistoryService;
  private final ApplicationEventPublisher eventPublisher;

  /**
   * 가져오기 결과와, 성과 판정에 쓸 이번 요청의 가장 최근 운동(새로 저장한 것이 없으면 null).
   * 성과 판정은 저장 트랜잭션 밖에서 호출자가 한다(GPS·실내런 저장과 같은 이유).
   */
  public record ImportOutcome(ImportWorkoutsResponse response, WorkoutSession latestImported) {}

  /** 저장하지 않고 분류만 한다 — "가져올 운동 N건" 배너와 목록용. */
  @Transactional(readOnly = true)
  public ImportWorkoutsResponse preview(UUID userId, ImportWorkoutsRequest request) {
    List<ImportWorkoutsRequest.Item> items = requireItems(request);
    return classify(userId, null, null, items, OffsetDateTime.now()).response();
  }

  @Transactional
  public ImportOutcome importWorkouts(AuthPrincipal principal, ImportWorkoutsRequest request) {
    List<ImportWorkoutsRequest.Item> items = requireItems(request);
    // 같은 사용자의 동시 가져오기를 직렬화해 중복 확인과 저장 사이의 경합을 막는다.
    AppUser user = appUserRepository.getRequiredForUpdate(principal.userId());
    ImportOutcome outcome = classify(principal.userId(), principal, user, items, OffsetDateTime.now());

    WorkoutSession latest = outcome.latestImported();
    if (latest != null
        && !latest.getEndedAt().isBefore(OffsetDateTime.now().minus(FRESH_WORKOUT_WINDOW))) {
      // 방금 끝난 운동만 실외·실내와 같은 "뛰었다" 알림을 보낸다. 지난 운동을 몰아서 가져올 때
      // 알림이 쏟아지거나 며칠 전 운동을 방금 뛴 것처럼 알리지 않도록, 요청당 한 번만.
      eventPublisher.publishEvent(new WorkoutEvents.WorkoutSavedEvent(
          principal.userId(), user.getNickname(), latest.getDistanceM()));
    }
    return outcome;
  }

  private static List<ImportWorkoutsRequest.Item> requireItems(ImportWorkoutsRequest request) {
    if (request == null || request.items() == null || request.items().isEmpty()) {
      throw ApiException.badRequest("items_empty");
    }
    if (request.items().size() > MAX_ITEMS) {
      throw ApiException.badRequest("too_many_items");
    }
    return request.items();
  }

  /**
   * 항목을 요청 순서대로 분류한다. {@code principal}이 null이면 미리보기(저장 안 함)다.
   *
   * <p>같은 요청 안의 항목끼리도 중복·충돌을 본다(예: 삼성헬스와 Strava가 같은 러닝을 각각
   * Health Connect에 쓴 경우). 저장 모드에서는 앞 항목이 이미 DB에 들어가 있어 조회로 잡히고,
   * 미리보기에서는 앞서 "가져올 수 있음"으로 분류한 항목을 메모리에서 함께 비교한다.
   */
  private ImportOutcome classify(
      UUID userId, AuthPrincipal principal, AppUser user,
      List<ImportWorkoutsRequest.Item> items, OffsetDateTime now) {
    boolean save = principal != null;
    List<Imported> imported = new ArrayList<>();
    List<Skipped> skipped = new ArrayList<>();
    List<Conflict> conflicts = new ArrayList<>();
    Set<String> seenKeys = new HashSet<>();
    List<Accepted> acceptedInPreview = new ArrayList<>();
    WorkoutSession latest = null;

    for (ImportWorkoutsRequest.Item raw : items) {
      if (raw == null) {
        skipped.add(new Skipped(null, null, "INVALID_ITEM"));
        continue;
      }
      ParsedItem item;
      try {
        item = parse(raw, now);
      } catch (InvalidItem e) {
        skipped.add(new Skipped(raw.externalApp(), raw.externalId(), e.reason));
        continue;
      }

      String key = item.externalApp() + "\n" + item.externalId();
      if (!seenKeys.add(key)
          || workoutSessionRepository
              .findIdByUserIdAndExternalKey(userId, item.externalApp(), item.externalId())
              .isPresent()) {
        skipped.add(new Skipped(item.externalApp(), item.externalId(), "DUPLICATE_EXTERNAL"));
        continue;
      }

      List<Overlap> overlaps = findOverlaps(userId, item, save ? List.of() : acceptedInPreview);
      if (!overlaps.isEmpty() && !replacementMatches(item, overlaps)) {
        conflicts.add(toConflict(item, overlaps));
        continue;
      }

      if (!save) {
        imported.add(new Imported(item.externalApp(), item.externalId(), null));
        acceptedInPreview.add(new Accepted(item));
        continue;
      }

      // 사용자가 "가져온 기록으로 바꾸기"를 고른 경우 — 기존 기록을 일반 삭제와 똑같이 지운다
      // (레이스 반영 거리 차감, 개인 기록 정리 포함). 그 뒤 저장하므로 같은 운동이 두 번 남지 않는다.
      for (Overlap overlap : overlaps) {
        workoutMutationService.deleteForUser(principal, overlap.recordId());
      }
      WorkoutSession saved = saveImported(user, item, now);
      imported.add(new Imported(item.externalApp(), item.externalId(), saved.getId()));
      if (latest == null || saved.getStartedAt().isAfter(latest.getStartedAt())) {
        latest = saved;
      }
    }
    return new ImportOutcome(
        new ImportWorkoutsResponse(imported, skipped, conflicts, List.of()), latest);
  }

  private WorkoutSession saveImported(AppUser user, ParsedItem item, OffsetDateTime now) {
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

    activityHistoryService.recordSelf(
        userId,
        ActivityAction.WORKOUT_IMPORTED,
        ActivityTargetType.WORKOUT,
        saved.getId(),
        Map.of(
            "distanceM", item.distanceM(),
            "durationSec", item.durationSec(),
            "externalApp", item.externalApp()));

    // 레이스 반영은 실내런과 같은 구성원 승인 절차(그 레이스 기간·참가 이후 운동만).
    indoorApprovalService.createPendingImportApprovals(userId, saved, item.distanceM());

    // 신발은 등록 이후에 뛴 운동만 귀속한다.
    shoeService.attributeActiveShoeIfWornSince(userId, saved);
    return saved;
  }

  // ── 충돌 판정 ─────────────────────────────────────────────────────────────

  private record Overlap(
      Long recordId, String reason, String workoutType,
      OffsetDateTime startedAt, OffsetDateTime endedAt, int distanceM) {}

  /** 미리보기에서 앞서 "가져올 수 있음"으로 분류한 같은 요청의 항목. */
  private record Accepted(ParsedItem item) {}

  private List<Overlap> findOverlaps(UUID userId, ParsedItem item, List<Accepted> batch) {
    // 같은 운동 판정의 허용 오차만큼 넓혀 후보를 찾는다. 실제 판정은 규칙 클래스가 한다.
    OffsetDateTime from = item.startedAt().minus(ImportDuplicateRules.TIME_TOLERANCE).minusSeconds(1);
    OffsetDateTime to = item.endedAt().plus(ImportDuplicateRules.TIME_TOLERANCE).plusSeconds(1);
    OffsetDateTime startedFrom = from.minusSeconds(Distance.MAX_DURATION_SEC);

    List<Overlap> out = new ArrayList<>();
    for (var c : workoutSessionRepository.findOverlapCandidates(userId, startedFrom, from, to)) {
      ImportDuplicateRules.Verdict verdict = ImportDuplicateRules.judge(
          item.startedAt(), item.endedAt(), item.distanceM(),
          c.getStartedAt(), c.getEndedAt(), c.getDistanceM());
      if (verdict != ImportDuplicateRules.Verdict.NONE) {
        out.add(new Overlap(c.getId(), verdict.name(), c.getWorkoutType().name(),
            c.getStartedAt(), c.getEndedAt(), c.getDistanceM()));
      }
    }
    for (Accepted a : batch) {
      ParsedItem other = a.item();
      ImportDuplicateRules.Verdict verdict = ImportDuplicateRules.judge(
          item.startedAt(), item.endedAt(), item.distanceM(),
          other.startedAt(), other.endedAt(), other.distanceM());
      if (verdict != ImportDuplicateRules.Verdict.NONE) {
        out.add(new Overlap(null, verdict.name(), WorkoutType.IMPORTED.name(),
            other.startedAt(), other.endedAt(), other.distanceM()));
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
      Set<Long> replaceWorkoutIds) {}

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
    if (endedAt.isAfter(now.plus(FUTURE_SKEW))) throw new InvalidItem("INVALID_FUTURE");
    if (startedAt.isBefore(now.minus(MAX_AGE))) throw new InvalidItem("TOO_OLD");

    long wallClockSec = Duration.between(startedAt, endedAt).getSeconds();
    int durationSec = raw.durationSec() != null ? raw.durationSec() : (int) Math.min(wallClockSec, Integer.MAX_VALUE);
    if (durationSec < 1 || durationSec > Distance.MAX_DURATION_SEC
        || durationSec > wallClockSec + TIME_CONSISTENCY_TOLERANCE_SEC) {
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
      calories = Math.max(1, Math.round(distance / 1000f * KCAL_PER_KM));
    } else if (raw.calories() < 0 || raw.calories() > MAX_CALORIES) {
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
        durationSec, distance, calories, Set.copyOf(replace));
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
