package com.runrace.backend.workout.controller;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.IsoTime;
import com.runrace.backend.common.PathPatterns;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.domain.ActivityTargetType;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.shoe.service.ShoeService;
import com.runrace.backend.workout.dto.CreateIndoorRunRequest;
import com.runrace.backend.workout.dto.CreateWorkoutRequest;
import com.runrace.backend.workout.dto.CreateWorkoutResponse;
import com.runrace.backend.workout.dto.ImportWorkoutsRequest;
import com.runrace.backend.workout.dto.ImportWorkoutsResponse;
import com.runrace.backend.workout.dto.IndoorRunVoteRequest;
import com.runrace.backend.workout.dto.Achievement;
import com.runrace.backend.workout.dto.PersonalBestResult;
import com.runrace.backend.workout.dto.PersonalBestRow;
import com.runrace.backend.workout.service.AchievementService;
import com.runrace.backend.workout.service.PersonalBestService;
import com.runrace.backend.workout.dto.UpdateWorkoutImageRequest;
import com.runrace.backend.workout.dto.UpdateWorkoutMemoRequest;
import com.runrace.backend.workout.dto.UpdateWorkoutShoeRequest;
import com.runrace.backend.workout.dto.WorkoutComparisonResponse;
import com.runrace.backend.workout.dto.WorkoutDetailResponse;
import com.runrace.backend.workout.dto.WorkoutListItem;
import com.runrace.backend.workout.dto.WorkoutShareResponse;
import com.runrace.backend.workout.dto.WorkoutSummaryResponse;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.repository.WorkoutSessionRepository.WorkoutListView;
import com.runrace.backend.workout.service.WorkoutService;
import com.runrace.backend.workout.service.WorkoutQueryService;
import com.runrace.backend.workout.service.IndoorRunVoteService;
import com.runrace.backend.workout.service.WorkoutImportService;
import com.runrace.backend.workout.service.WorkoutMutationService;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/workouts")
@RequiredArgsConstructor
public class WorkoutController {
  private static final Logger log = LoggerFactory.getLogger(WorkoutController.class);
  private static final String ID_PATH = PathPatterns.ID;

  private final WorkoutService workoutService;
  private final WorkoutQueryService workoutQueryService;
  private final IndoorRunVoteService indoorRunVoteService;
  private final WorkoutMutationService workoutMutationService;
  private final WorkoutImportService workoutImportService;
  private final PersonalBestService personalBestService;
  private final AchievementService achievementService;
  private final ShoeService shoeService;
  private final ActivityHistoryService activityHistoryService;

  /**
   * 이 안에 이미 시작 이력이 있으면 중복으로 보고 건너뛴다. 시작 직후 실수로 종료하고
   * 다시 시작하는 정도는 한 번으로 묶이지만, 연타로 이력을 채우는 것은 막힌다.
   */
  private static final Duration WORKOUT_START_DEDUPE_WINDOW = Duration.ofMinutes(1);

  /**
   * GPS 운동 시작 버튼을 누른 시점의 사용자 활동 기록.
   *
   * <p>이 시점에는 아직 운동 행이 없으므로 target은 WORKOUT이 아니라 USER다. 이전에는
   * targetType=WORKOUT에 사용자 UUID를 넣어, "특정 운동에 대한 이력"을 찾는
   * (target_type, target_id, occurred_at) 인덱스를 무의미하게 만들었다.
   *
   * <p>대상 엔티티가 없어 멱등 키를 만들 수 없으므로 시간 창으로 중복을 억제한다.
   */
  @PostMapping("/start")
  public ResponseEntity<Void> recordStart(AuthPrincipal principal) {
    activityHistoryService.recordSelfOnce(
        principal.userId(), ActivityAction.WORKOUT_STARTED,
        ActivityTargetType.USER, principal.userId(), WORKOUT_START_DEDUPE_WINDOW);
    return ResponseEntity.noContent().build();
  }

  @PostMapping
  public ResponseEntity<CreateWorkoutResponse> create(
      AuthPrincipal principal, @RequestBody CreateWorkoutRequest body) {
    // DTO를 서비스 입력으로 변환하기 전에 null을 거절한다(변환 중 NPE → 500 방지).
    if (body.path() == null || body.path().isEmpty()) {
      throw ApiException.badRequest("path_empty");
    }
    if (body.path().stream().anyMatch(java.util.Objects::isNull)) {
      throw ApiException.badRequest("path_point_invalid");
    }
    if (body.startedAt() == null || body.endedAt() == null) {
      throw ApiException.badRequest("time_range_invalid");
    }
    List<WorkoutService.PathPoint> path =
        body.path().stream()
            .map(p -> new WorkoutService.PathPoint(
                p.lat(), p.lng(), p.t(), p.ele(), p.breakBefore()))
            .toList();
    WorkoutService.SavedWorkout result =
        workoutService.create(
            principal,
            OffsetDateTime.parse(body.startedAt()),
            body.startedAtLocal(),
            OffsetDateTime.parse(body.endedAt()),
            body.durationSec(),
            body.distanceM(),
            body.calories(),
            body.avgPaceSecPerKm(),
            path,
            body.ghostWorkoutId(),
            body.ghostResult(),
            body.clientWorkoutId());
    WorkoutSession session = result.session();

    // 재시도로 같은 요청이 다시 들어온 경우 축하 계산을 건너뛴다.
    // 첫 요청이 이미 PB를 갱신해 뒀으므로 다시 판정하면 "갱신 없음"이 나와, 값이 있는 것처럼
    // 보이지만 실제로는 틀린 응답이 된다. 계산 비용도 그대로 든다.
    if (result.deduplicated()) {
      return ResponseEntity.ok(new CreateWorkoutResponse(session.getId(), null, List.of()));
    }

    // 여기부터는 축하(PB·성과) 계산 — 운동 저장 트랜잭션은 이미 커밋됐다.
    // 이 단계에서 예외로 500을 내면 프론트 withRetry가 저장 자체를 다시 POST해 중복 기록이 생기므로,
    // 실패해도 삼켜 기록하고 저장 성공 응답을 내려보낸다.
    PersonalBestResult pb = null;
    try {
      pb = body.bestSegments() != null
          ? personalBestService.evaluate(principal.userId(), session.getId(), body.bestSegments()).orElse(null)
          : null;
    } catch (RuntimeException e) {
      log.error("PB 판정 실패 — 운동 저장은 완료됨 (workoutId={})", session.getId(), e);
    }
    List<Achievement> achievements = List.of();
    try {
      achievements = achievementService.evaluate(principal.userId(), session);
    } catch (RuntimeException e) {
      log.error("오늘의 성과 판정 실패 — 운동 저장은 완료됨 (workoutId={})", session.getId(), e);
    }
    return ResponseEntity.ok(new CreateWorkoutResponse(session.getId(), pb, achievements));
  }

  /** 실내러닝 등록 — path 없이 거리·시간만 입력. */
  @PostMapping("/indoor")
  public ResponseEntity<CreateWorkoutResponse> createIndoor(
      AuthPrincipal principal, @RequestBody CreateIndoorRunRequest body) {
    WorkoutService.SavedWorkout result = workoutService.createIndoor(
        principal,
        body.distanceM(),
        body.durationSec(),
        body.startedAt(),
        body.startedAtLocal(),
        body.imageUrl(),
        body.clientWorkoutId());
    WorkoutSession session = result.session();

    // 재시도로 같은 요청이 다시 들어온 경우 성과 판정을 건너뛴다(GPS 경로와 동일한 이유).
    if (result.deduplicated()) {
      return ResponseEntity.ok(new CreateWorkoutResponse(session.getId(), null, List.of()));
    }

    // 실내런도 전체 누적 성과에는 포함한다. AchievementService가 소급 기록에 대해
    // 오늘/이번 주/이번 달처럼 현재 기간에 종속된 성과만 제외한다.
    List<Achievement> achievements = List.of();
    try {
      achievements = achievementService.evaluate(principal.userId(), session);
    } catch (RuntimeException e) {
      log.error("실내런 성과 판정 실패 — 운동 저장은 완료됨 (workoutId={})", session.getId(), e);
    }
    return ResponseEntity.ok(new CreateWorkoutResponse(session.getId(), null, achievements));
  }

  /**
   * Health Connect 운동 가져오기 미리보기 — 저장하지 않고 항목마다 가져올 수 있는지, 이미 가져왔는지,
   * 기존 기록과 겹치는지만 알려 준다("가져올 운동 N건" 배너와 목록용).
   */
  @PostMapping("/import/preview")
  public ResponseEntity<ImportWorkoutsResponse> previewImport(
      AuthPrincipal principal, @RequestBody ImportWorkoutsRequest body) {
    return ResponseEntity.ok(workoutImportService.preview(principal.userId(), body));
  }

  /**
   * Health Connect 운동 가져오기(배치·멱등). 같은 요청을 다시 보내면 이미 가져온 항목은
   * DUPLICATE_EXTERNAL로 건너뛴다. 기존 기록과 겹치는 항목은 저장하지 않고 conflicts로 돌려준다.
   */
  @PostMapping("/import")
  public ResponseEntity<ImportWorkoutsResponse> importWorkouts(
      AuthPrincipal principal, @RequestBody ImportWorkoutsRequest body) {
    WorkoutImportService.ImportOutcome outcome = workoutImportService.importWorkouts(principal, body);
    ImportWorkoutsResponse response = outcome.response();
    WorkoutSession latest = outcome.latestImported();
    if (latest == null) return ResponseEntity.ok(response);

    // 저장 트랜잭션은 이미 커밋됐다. 성과 판정 실패로 500을 내면 클라이언트가 재시도해도
    // 모두 "이미 가져옴"으로 건너뛰어 결과를 잃으므로, 실패는 삼키고 저장 결과를 돌려준다.
    // 여러 건을 한꺼번에 가져와도 성과는 가장 최근 운동 기준으로 한 번만 판정하되, 누적 거리·횟수
    // 마일스톤은 이번 요청 전체의 순증가분으로 본다 — 묶음 중간에 100km·10회를 넘겨도 한 번 뜬다.
    // PB는 구간 기록이 없어 판정하지 않는다.
    List<Achievement> achievements = List.of();
    try {
      achievements = achievementService.evaluate(principal.userId(), latest, outcome.added());
    } catch (RuntimeException e) {
      log.error("가져오기 성과 판정 실패 — 저장은 완료됨 (workoutId={})", latest.getId(), e);
    }
    return ResponseEntity.ok(new ImportWorkoutsResponse(
        response.imported(), response.skipped(), response.conflicts(), achievements));
  }

  /** 실내러닝 승인/거부 투표. */
  @PostMapping("/{id:" + ID_PATH + "}/vote")
  public ResponseEntity<Void> vote(
      AuthPrincipal principal,
      @PathVariable("id") Long id,
      @RequestBody IndoorRunVoteRequest body) {
    indoorRunVoteService.vote(principal, id, body.approved());
    return ResponseEntity.noContent().build();
  }

  /** 전체 운동 기록 요약 (내정보). */
  @GetMapping("/summary")
  public ResponseEntity<WorkoutSummaryResponse> summary(AuthPrincipal principal) {
    return ResponseEntity.ok(workoutQueryService.summaryForUser(principal.userId()));
  }

  /** 내 개인 기록(PB) 목록 — NSM 페이스 자동 입력 등. */
  @GetMapping("/personal-bests")
  public ResponseEntity<List<PersonalBestRow>> personalBests(AuthPrincipal principal) {
    return ResponseEntity.ok(personalBestService.listForUser(principal.userId()));
  }

  /** 기록 달력용 — 연도별 운동 목록. */
  @GetMapping
  public ResponseEntity<List<WorkoutListItem>> list(
      AuthPrincipal principal, @RequestParam Integer year) {
    return ResponseEntity.ok(listItems(workoutQueryService.listForUserInYear(principal.userId(), year)));
  }

  @GetMapping("/range")
  public ResponseEntity<List<WorkoutListItem>> listDateRange(
      AuthPrincipal principal,
      @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
      @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
    return ResponseEntity.ok(listItems(workoutQueryService.listForUserInDateRange(principal.userId(), from, to)));
  }

  private static List<WorkoutListItem> listItems(List<WorkoutListView> sessions) {
    return sessions.stream()
        .map(session -> new WorkoutListItem(
            session.getId(),
            IsoTime.format(session.getStartedAt()),
            session.getStartedAtLocal().toString(),
            IsoTime.format(session.getEndedAt()),
            session.getDurationSec(),
            session.getDistanceM(),
            session.getCalories(),
            session.getAvgPaceSecPerKm(),
            session.getWorkoutType().name()))
        .toList();
  }

  @GetMapping("/{id:" + ID_PATH + "}")
  public ResponseEntity<WorkoutDetailResponse> detail(
      AuthPrincipal principal, @PathVariable("id") Long id) {
    WorkoutSession session = workoutQueryService.getForUser(principal.userId(), id);
    return ResponseEntity.ok(
        WorkoutDetailResponse.from(session, workoutService.toPath(session.getPathJson())));
  }

  /** 공개 공유 페이지 — 인증 불필요. 가져온(IMPORTED) 기록은 소유자 본인만 볼 수 있다. */
  @GetMapping("/{id:" + ID_PATH + "}/share")
  public ResponseEntity<WorkoutShareResponse> share(
      Optional<AuthPrincipal> principal, @PathVariable("id") Long id) {
    WorkoutSession session =
        workoutQueryService.getForShare(principal.map(AuthPrincipal::userId), id);
    return ResponseEntity.ok(
        WorkoutShareResponse.from(session, workoutService.toSharePath(session.getPathJson())));
  }

  @GetMapping("/{id:" + ID_PATH + "}/comparison")
  public ResponseEntity<WorkoutComparisonResponse> comparison(
      AuthPrincipal principal, @PathVariable("id") Long id) {
    return ResponseEntity.ok(workoutQueryService.getComparison(principal, id));
  }

  @PatchMapping("/{id:" + ID_PATH + "}/memo")
  public ResponseEntity<Void> updateMemo(
      AuthPrincipal principal,
      @PathVariable("id") Long id,
      @RequestBody UpdateWorkoutMemoRequest body) {
    workoutMutationService.updateMemo(principal, id, body.memo());
    return ResponseEntity.noContent().build();
  }

  /** 운동 사진 설정·교체·삭제 — imageUrl이 null/blank면 삭제. */
  @PatchMapping("/{id:" + ID_PATH + "}/image")
  public ResponseEntity<Void> updateImage(
      AuthPrincipal principal,
      @PathVariable("id") Long id,
      @RequestBody UpdateWorkoutImageRequest body) {
    workoutMutationService.updateImage(principal, id, body.imageUrl());
    return ResponseEntity.noContent().build();
  }

  /** 러닝의 신발 귀속 변경 — shoeId가 null이면 해제. */
  @PatchMapping("/{id:" + ID_PATH + "}/shoe")
  public ResponseEntity<Void> updateShoe(
      AuthPrincipal principal,
      @PathVariable("id") Long id,
      @RequestBody UpdateWorkoutShoeRequest body) {
    shoeService.reassignWorkoutShoe(principal.userId(), id, body.shoeId());
    return ResponseEntity.noContent().build();
  }

  /**
   * @deprecated 현재 프론트는 {@link #deleteByPost}(POST /{id}/delete)만 호출한다 — 정적 export
   *     환경에서 DELETE 메서드가 막히는 경우가 있어 우회 경로가 표준이 됐다. 이 핸들러는 구버전
   *     앱의 잔존 호출 가능성 때문에 유지한다. 구버전 사용률이 떨어진 뒤 제거할 것
   *     (AuthController의 PATCH /me/language와 같은 정리 대상).
   */
  @Deprecated
  @DeleteMapping("/{id:" + ID_PATH + "}")
  public ResponseEntity<Void> delete(AuthPrincipal principal, @PathVariable("id") Long id) {
    workoutMutationService.deleteForUser(principal, id);
    return ResponseEntity.noContent().build();
  }

  /** 운동 삭제 — 정적 export 환경에서 DELETE가 막히는 경우가 있어 POST 경로가 표준이다. */
  @PostMapping("/{id:" + ID_PATH + "}/delete")
  public ResponseEntity<Void> deleteByPost(AuthPrincipal principal, @PathVariable("id") Long id) {
    workoutMutationService.deleteForUser(principal, id);
    return ResponseEntity.noContent().build();
  }
}
