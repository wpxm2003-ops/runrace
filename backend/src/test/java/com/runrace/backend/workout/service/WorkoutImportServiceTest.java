package com.runrace.backend.workout.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.service.IndoorApprovalService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.IsoTime;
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
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class WorkoutImportServiceTest {
  private static final String SHEALTH = "com.sec.android.app.shealth";
  private static final String STRAVA = "com.strava";

  @Mock WorkoutSessionRepository workoutRepository;
  @Mock AppUserRepository userRepository;
  @Mock IndoorApprovalService indoorApprovalService;
  @Mock ShoeService shoeService;
  @Mock ShoeService.ImportShoeAttribution shoeAttribution;
  @Mock WorkoutMutationService workoutMutationService;
  @Mock ActivityHistoryService activityHistoryService;

  private WorkoutImportService service;
  private UUID userId;
  private AuthPrincipal principal;
  private AppUser user;
  private final AtomicLong nextId = new AtomicLong(100);
  private final List<WorkoutSession> saved = new ArrayList<>();

  @BeforeEach
  void setUp() {
    service = new WorkoutImportService(
        workoutRepository, userRepository, indoorApprovalService, shoeService,
        workoutMutationService, activityHistoryService);
    userId = UUID.randomUUID();
    principal = new AuthPrincipal(userId, "uid");
    user = AppUser.builder().id(userId).nickname("러너").build();
    when(userRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
    when(shoeService.startImportAttribution(userId)).thenReturn(shoeAttribution);
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any()))
        .thenReturn(List.of());
    when(workoutRepository.save(any(WorkoutSession.class))).thenAnswer(inv -> {
      WorkoutSession s = inv.getArgument(0);
      ReflectionTestUtils.setField(s, "id", nextId.getAndIncrement());
      saved.add(s);
      return s;
    });
  }

  private static ImportWorkoutsRequest.Item item(
      String app, String id, OffsetDateTime start, int minutes, int distanceM) {
    return new ImportWorkoutsRequest.Item(
        id, app, start.toString(), null, start.plusMinutes(minutes).toString(),
        minutes * 60, distanceM, null, null);
  }

  private static ImportWorkoutsRequest.Item replacing(
      ImportWorkoutsRequest.Item base, List<Long> ids) {
    return new ImportWorkoutsRequest.Item(
        base.externalId(), base.externalApp(), base.startedAt(), base.startedAtLocal(),
        base.endedAt(), base.durationSec(), base.distanceM(), base.calories(), ids);
  }

  private static ImportWorkoutsRequest req(ImportWorkoutsRequest.Item... items) {
    return new ImportWorkoutsRequest(List.of(items));
  }

  private record Candidate(
      Long id, OffsetDateTime startedAt, OffsetDateTime endedAt, int distanceM,
      WorkoutType workoutType) implements WorkoutSessionRepository.OverlapCandidateView {
    public Long getId() { return id; }
    public OffsetDateTime getStartedAt() { return startedAt; }
    public OffsetDateTime getEndedAt() { return endedAt; }
    public int getDistanceM() { return distanceM; }
    public WorkoutType getWorkoutType() { return workoutType; }
  }

  private record ExternalKey(Long id, String externalApp, String externalId)
      implements WorkoutSessionRepository.ExternalKeyView {
    public Long getId() { return id; }
    public String getExternalApp() { return externalApp; }
    public String getExternalId() { return externalId; }
    public boolean getNeedsRoute() { return false; }
  }

  private static OffsetDateTime hoursAgo(int hours) {
    return OffsetDateTime.now(ZoneOffset.UTC).withNano(0).minusHours(hours);
  }

  // ── 저장 ──────────────────────────────────────────────────────────────

  @Test
  void 새_러닝을_가져오면_경로_없는_IMPORTED_기록으로_저장하고_레이스는_승인_절차로_넘긴다() {
    OffsetDateTime start = hoursAgo(2);

    var outcome = service.importWorkouts(principal, req(item(SHEALTH, "hc-1", start, 50, 10_000)));

    assertEquals(1, outcome.response().imported().size());
    assertEquals(100L, outcome.response().imported().get(0).recordId());
    WorkoutSession s = saved.get(0);
    assertSame(s, outcome.latestImported());
    assertEquals(WorkoutType.IMPORTED, s.getWorkoutType());
    assertEquals(ExternalSource.HEALTH_CONNECT, s.getExternalSource());
    assertEquals(SHEALTH, s.getExternalApp());
    assertEquals("hc-1", s.getExternalId());
    assertEquals("[]", s.getPathJson());
    assertEquals(3000, s.getDurationSec());
    assertEquals(300, s.getAvgPaceSecPerKm());
    assertEquals(650, s.getCalories()); // 칼로리가 없으면 거리로 추정
    assertTrue(s.getImportedAt() != null);

    // 레이스 거리에는 바로 더하지 않고 실내런과 같은 구성원 승인을 거친다.
    verify(indoorApprovalService).createPendingImportApprovals(eq(userId), eq(s), eq(10_000), any(), any());
    verify(shoeAttribution).attribute(s);
    verify(activityHistoryService).recordSelf(
        eq(userId), eq(ActivityAction.WORKOUT_IMPORTED), eq(ActivityTargetType.WORKOUT),
        eq(100L), eq(Map.of("distanceM", 10_000, "durationSec", 3000)));
  }

  @Test
  void 탈퇴한_계정은_가져오기를_저장하지_못한다() {
    when(userRepository.getRequiredActiveForUpdate(userId))
        .thenThrow(ApiException.notFound("user_not_found"));

    ApiException error = assertThrows(ApiException.class, () -> service.importWorkouts(
        principal, req(item(SHEALTH, "hc-1", hoursAgo(2), 50, 10_000))));

    assertEquals("user_not_found", error.code());
    verifyNoInteractions(workoutRepository, activityHistoryService, indoorApprovalService, shoeService);
  }

  /**
   * 라이벌·레이스 동료의 "방금 뛰었다" 푸시(WorkoutNotifications.onWorkoutSaved)는 WorkoutSavedEvent로만
   * 나간다. 가져오기 서비스는 이벤트 발행 수단 자체를 갖지 않아, 방금 끝난 운동을 가져와도 그 푸시가 나갈
   * 길이 없다. 다른 사람에게 보이는 길은 레이스 구성원 승인 요청(IndoorApprovalService)뿐이다.
   */
  @Test
  void 방금_끝난_운동을_가져와도_라이벌_레이스_푸시_이벤트를_발행하지_않는다() {
    for (var field : WorkoutImportService.class.getDeclaredFields()) {
      assertFalse(
          org.springframework.context.ApplicationEventPublisher.class.isAssignableFrom(field.getType()),
          "WorkoutImportService가 이벤트를 발행하면 가져온 운동이 라이벌 푸시로 나갈 수 있다: " + field);
    }

    var outcome = service.importWorkouts(principal, req(
        item(SHEALTH, "a", hoursAgo(2), 30, 7_000),
        item(SHEALTH, "b", hoursAgo(1), 30, 4_000)));

    assertEquals(2, saved.size());
    assertEquals("b", outcome.latestImported().getExternalId());
    // 레이스에는 구성원 승인 요청으로만 간다. 두 항목의 요청은 한 묶음에 모였다가, 저장을 다 마친 뒤
    // 한 번에 발행된다(레이스당 푸시 한 통).
    var requests = ArgumentCaptor.forClass(IndoorApprovalService.ImportApprovalRequests.class);
    InOrder order = inOrder(indoorApprovalService);
    order.verify(indoorApprovalService, times(2))
        .createPendingImportApprovals(eq(userId), any(), anyInt(), any(), requests.capture());
    order.verify(indoorApprovalService).publishImportApprovalRequests(userId, requests.getValue());
    assertSame(requests.getAllValues().get(0), requests.getAllValues().get(1));
  }

  // ── 완전 중복(멱등) ──────────────────────────────────────────────────────

  @Test
  void 이미_가져온_기록은_건너뛴다() {
    when(workoutRepository.findExternalKeys(eq(userId), any()))
        .thenReturn(List.of(new ExternalKey(55L, SHEALTH, "hc-1")));

    var outcome = service.importWorkouts(principal, req(item(SHEALTH, "hc-1", hoursAgo(2), 30, 5_000)));

    assertEquals(List.of(new ImportWorkoutsResponse.Skipped(SHEALTH, "hc-1", "DUPLICATE_EXTERNAL")),
        outcome.response().skipped());
    assertTrue(saved.isEmpty());
    assertNull(outcome.latestImported());
    verifyNoInteractions(indoorApprovalService);
  }

  @Test
  void 같은_요청에_같은_기록이_두_번_있으면_한_번만_가져온다() {
    var it = item(SHEALTH, "hc-1", hoursAgo(2), 30, 5_000);

    var outcome = service.importWorkouts(principal, req(it, it));

    assertEquals(1, saved.size());
    assertEquals("DUPLICATE_EXTERNAL", outcome.response().skipped().get(0).reason());
  }

  @Test
  void 같은_외부_ID라도_앱이_다르면_다른_기록이다() {
    service.importWorkouts(principal, req(
        item(SHEALTH, "same-id", hoursAgo(30), 30, 5_000),
        item(STRAVA, "same-id", hoursAgo(5), 30, 5_000)));

    assertEquals(2, saved.size());
  }

  // ── 충돌 ──────────────────────────────────────────────────────────────

  @Test
  void 기존_GPS_기록과_같은_운동이면_저장하지_않고_충돌로_돌려준다() {
    OffsetDateTime start = hoursAgo(2);
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenReturn(List.of(
        new Candidate(7L, start.plusMinutes(1), start.plusMinutes(51), 10_200, WorkoutType.GPS)));

    var outcome = service.importWorkouts(principal, req(item(SHEALTH, "hc-1", start, 50, 10_000)));

    assertTrue(saved.isEmpty());
    var conflict = outcome.response().conflicts().get(0);
    assertEquals("SAME_WORKOUT", conflict.reason());
    assertEquals(7L, conflict.conflictWith().get(0).recordId());
    assertEquals("GPS", conflict.conflictWith().get(0).workoutType());
    verifyNoInteractions(indoorApprovalService, workoutMutationService);
  }

  @Test
  void 시간만_겹치는_기존_기록도_충돌이다() {
    OffsetDateTime start = hoursAgo(2);
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenReturn(List.of(
        new Candidate(7L, start.plusMinutes(10), start.plusMinutes(20), 2_000, WorkoutType.GPS)));

    var outcome = service.importWorkouts(principal, req(item(SHEALTH, "hc-1", start, 50, 10_000)));

    assertEquals("TIME_OVERLAP", outcome.response().conflicts().get(0).reason());
    assertTrue(saved.isEmpty());
  }

  @Test
  void 후보로_조회됐어도_실제로_겹치지_않으면_가져온다() {
    OffsetDateTime start = hoursAgo(2);
    // 허용 오차만큼 넓힌 조회 구간에는 들지만 끝점만 맞닿은 앞 운동
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenReturn(List.of(
        new Candidate(7L, start.minusMinutes(30), start, 3_000, WorkoutType.GPS)));

    var outcome = service.importWorkouts(principal, req(item(SHEALTH, "hc-1", start, 50, 10_000)));

    assertTrue(outcome.response().conflicts().isEmpty());
    assertEquals(1, saved.size());
  }

  @Test
  void 바꾸기를_고르면_가져온_기록을_저장하고_기존_기록을_그것으로_대체한다() {
    OffsetDateTime start = hoursAgo(2);
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenReturn(List.of(
        new Candidate(7L, start, start.plusMinutes(50), 10_000, WorkoutType.GPS)));

    var outcome = service.importWorkouts(principal, req(
        replacing(item(SHEALTH, "hc-1", start, 50, 10_000), List.of(7L))));

    // 저장이 먼저여야 기존 기록의 개인 기록을 새 기록(100)으로 옮길 수 있다 — 일반 삭제는 PB를 지운다.
    var order = org.mockito.Mockito.inOrder(workoutRepository, workoutMutationService);
    order.verify(workoutRepository).save(any(WorkoutSession.class));
    order.verify(workoutMutationService).replaceWith(principal, 7L, 100L);
    verify(workoutMutationService, org.mockito.Mockito.never()).deleteForUser(any(), any());
    assertEquals(1, saved.size());
    assertTrue(outcome.response().conflicts().isEmpty());
  }

  /**
   * 기존 기록이 완주를 만든 레이스 — 그 기록을 지우면 완주가 풀린다. 승인 대기를 지우기 전에 만들면 그
   * 레이스는 완주라 건너뛰어 대체 기록이 레이스에 들어가지 않는다. 지운 뒤 레이스를 풀어 승인 대기를 만든다.
   * 지우기 전에도 한 번 풀어 진행 중 레이스 행을 id 순으로 먼저 잠근다(삭제가 일부 레이스만 먼저 잠그지 않게).
   */
  @Test
  void 바꾸기는_기존_기록을_지운_뒤_진행_중_레이스를_풀어_승인_대기를_만든다() {
    OffsetDateTime start = hoursAgo(2);
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenReturn(List.of(
        new Candidate(7L, start, start.plusMinutes(50), 10_000, WorkoutType.GPS)));

    service.importWorkouts(principal, req(
        replacing(item(SHEALTH, "hc-1", start, 50, 10_000), List.of(7L))));

    InOrder order = inOrder(workoutMutationService, indoorApprovalService);
    order.verify(indoorApprovalService).activeRacesForImport(eq(userId), any());
    order.verify(workoutMutationService).replaceWith(principal, 7L, 100L);
    order.verify(indoorApprovalService).activeRacesForImport(eq(userId), any());
    order.verify(indoorApprovalService)
        .createPendingImportApprovals(eq(userId), any(), eq(10_000), any(), any());
    verify(indoorApprovalService, times(2)).activeRacesForImport(eq(userId), any());
  }

  /** 지울 기록이 아직 신발 누적에 들어 있을 때 귀속하면, 실제로는 못 미친 교체 목표 알림이 나갈 수 있다. */
  @Test
  void 바꾸기는_기존_기록을_지운_뒤_신발에_귀속한다() {
    OffsetDateTime start = hoursAgo(2);
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenReturn(List.of(
        new Candidate(7L, start, start.plusMinutes(50), 10_000, WorkoutType.GPS)));

    service.importWorkouts(principal, req(
        replacing(item(SHEALTH, "hc-1", start, 50, 10_000), List.of(7L))));

    InOrder order = inOrder(workoutMutationService, shoeService, shoeAttribution);
    order.verify(workoutMutationService).replaceWith(principal, 7L, 100L);
    order.verify(shoeService).startImportAttribution(userId);
    order.verify(shoeAttribution).attribute(any());
  }

  /** 성과 판정용 순증가분 — 새로 저장한 기록 합에서 바꾸기로 지운 기록을 뺀다. */
  @Test
  void 누적_성과용_순증가분은_바꾸기로_지운_기록을_뺀다() {
    OffsetDateTime start = hoursAgo(2);
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenReturn(List.of(
        new Candidate(7L, start, start.plusMinutes(50), 10_000, WorkoutType.GPS)));

    var outcome = service.importWorkouts(principal, req(
        replacing(item(SHEALTH, "hc-1", start, 50, 10_200), List.of(7L)),
        item(SHEALTH, "hc-2", hoursAgo(30), 30, 5_000)));

    assertEquals(new AchievementService.Added(5_200, 1), outcome.added());
  }

  @Test
  void 바꿀_대상이_지금의_충돌_상대와_다르면_지우지_않고_다시_충돌로_돌려준다() {
    OffsetDateTime start = hoursAgo(2);
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenReturn(List.of(
        new Candidate(7L, start, start.plusMinutes(50), 10_000, WorkoutType.GPS),
        new Candidate(8L, start.plusMinutes(5), start.plusMinutes(15), 1_500, WorkoutType.GPS)));

    var outcome = service.importWorkouts(principal, req(
        replacing(item(SHEALTH, "hc-1", start, 50, 10_000), List.of(7L))));

    verifyNoInteractions(workoutMutationService);
    assertTrue(saved.isEmpty());
    assertEquals(List.of(7L, 8L), outcome.response().conflicts().get(0).conflictWith().stream()
        .map(ImportWorkoutsResponse.ConflictWith::recordId).toList());
  }

  @Test
  void 남의_기록이나_겹치지_않는_기록은_바꾸기로_지울_수_없다() {
    // 충돌이 없는데 replaceWorkoutIds를 보냈다 — 지우지 않고(충돌 상대가 아니므로) 그냥 가져온다.
    var outcome = service.importWorkouts(principal, req(
        replacing(item(SHEALTH, "hc-1", hoursAgo(2), 50, 10_000), List.of(999L))));

    verifyNoInteractions(workoutMutationService);
    assertEquals(1, outcome.response().imported().size());
  }

  // ── 미리보기 ──────────────────────────────────────────────────────────

  @Test
  void 미리보기는_저장하지_않고_같은_요청_안의_겹침도_충돌로_알려준다() {
    OffsetDateTime start = hoursAgo(2);
    // 삼성헬스와 Strava가 같은 러닝을 각각 Health Connect에 쓴 경우
    var response = service.preview(userId, req(
        item(SHEALTH, "s-1", start, 50, 10_000),
        item(STRAVA, "st-1", start.plusMinutes(1), 49, 10_050)));

    assertTrue(saved.isEmpty());
    verifyNoInteractions(userRepository, indoorApprovalService, workoutMutationService);
    assertEquals(1, response.imported().size());
    assertNull(response.imported().get(0).recordId());
    var conflict = response.conflicts().get(0);
    assertEquals("st-1", conflict.externalId());
    assertNull(conflict.conflictWith().get(0).recordId());
  }

  @Test
  void 저장할_때도_같은_요청_안의_두_번째_기록은_앞에서_저장한_기록과_충돌한다() {
    OffsetDateTime start = hoursAgo(2);
    // 저장 모드에서는 앞 항목이 DB에 들어가 다음 조회에 잡힌다.
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any()))
        .thenAnswer(inv -> saved.stream()
            .map(s -> (WorkoutSessionRepository.OverlapCandidateView) new Candidate(
                s.getId(), s.getStartedAt(), s.getEndedAt(), s.getDistanceM(), s.getWorkoutType()))
            .toList());

    var outcome = service.importWorkouts(principal, req(
        item(SHEALTH, "s-1", start, 50, 10_000),
        item(STRAVA, "st-1", start.plusMinutes(1), 49, 10_050)));

    assertEquals(1, saved.size());
    assertEquals(100L, outcome.response().conflicts().get(0).conflictWith().get(0).recordId());
  }

  // ── 여러 항목(일괄 조회) ───────────────────────────────────────────────

  /** 가짜 DB의 운동 한 행 — 조회 쿼리가 보는 열만. */
  private record Row(
      Long id, OffsetDateTime startedAt, OffsetDateTime endedAt, int distanceM, WorkoutType type,
      String app, String externalId) {}

  /**
   * 기존 기록 조회를 요청 전체에 한 번씩으로 묶어도 결과는 항목마다 DB를 조회하던 때와 같아야 한다.
   * 가짜 DB가 두 쿼리의 SQL 조건을 그대로 흉내 내고 저장·바꾸기(삭제)를 반영하므로, 항목마다 조회하는
   * 구현에 넣어도 같은 응답이 나온다(이 시나리오로 이전 구현에서도 같은 결과임을 확인했다).
   * 시나리오: 잘못된 항목, DB에 이미 있는 외부 키, 바꾸기, 앞서 저장한 항목과의 충돌, 바꾸기로 지운
   * 기록의 외부 키 재사용, 기존 GPS와의 시간 겹침, 같은 요청 안의 중복, 멀리 떨어진 항목.
   */
  @Test
  void 여러_항목을_한_번에_가져와도_항목마다_조회하던_때와_결과가_같다() {
    OffsetDateTime r1Start = hoursAgo(10);
    OffsetDateTime r2Start = hoursAgo(20);
    List<Row> db = new ArrayList<>(List.of(
        new Row(7L, r1Start, r1Start.plusMinutes(50), 10_000, WorkoutType.IMPORTED, STRAVA, "st-r1"),
        new Row(8L, r2Start, r2Start.plusMinutes(30), 5_000, WorkoutType.GPS, null, null),
        new Row(9L, hoursAgo(40), hoursAgo(40).plusMinutes(30), 6_000, WorkoutType.IMPORTED, STRAVA, "st-old"),
        // 요청 전체 구간 안에 있지만 어느 항목과도 겹치지 않는 기록
        new Row(11L, hoursAgo(30), hoursAgo(30).plusMinutes(40), 7_000, WorkoutType.GPS, null, null)));
    when(workoutRepository.findExternalKeys(eq(userId), any())).thenAnswer(inv -> {
      java.util.Collection<String> ids = inv.getArgument(1);
      return db.stream().filter(r -> r.externalId() != null && ids.contains(r.externalId()))
          .map(r -> (WorkoutSessionRepository.ExternalKeyView) new ExternalKey(r.id(), r.app(), r.externalId()))
          .toList();
    });
    when(workoutRepository.findOverlapCandidates(eq(userId), any(), any(), any())).thenAnswer(inv -> {
      OffsetDateTime startedFrom = inv.getArgument(1);
      OffsetDateTime from = inv.getArgument(2);
      OffsetDateTime to = inv.getArgument(3);
      return db.stream()
          .filter(r -> !r.startedAt().isBefore(startedFrom) && r.startedAt().isBefore(to)
              && r.endedAt().isAfter(from))
          .sorted(java.util.Comparator.comparing(Row::startedAt))
          .map(r -> (WorkoutSessionRepository.OverlapCandidateView) new Candidate(
              r.id(), r.startedAt(), r.endedAt(), r.distanceM(), r.type()))
          .toList();
    });
    when(workoutRepository.save(any(WorkoutSession.class))).thenAnswer(inv -> {
      WorkoutSession s = inv.getArgument(0);
      ReflectionTestUtils.setField(s, "id", nextId.getAndIncrement());
      saved.add(s);
      db.add(new Row(s.getId(), s.getStartedAt(), s.getEndedAt(), s.getDistanceM(), s.getWorkoutType(),
          s.getExternalApp(), s.getExternalId()));
      return s;
    });
    org.mockito.Mockito.doAnswer(inv -> {
      Long id = inv.getArgument(1);
      db.removeIf(r -> r.id().equals(id));
      return null;
    }).when(workoutMutationService).replaceWith(eq(principal), any(), any());

    var bad = new ImportWorkoutsRequest.Item(
        "bad", SHEALTH, "not-a-time", null, hoursAgo(1).toString(), 60, 5_000, null, null);
    var outcome = service.importWorkouts(principal, req(
        bad,
        item(STRAVA, "st-old", hoursAgo(41), 30, 6_000),                               // DB에 있는 외부 키
        replacing(item(SHEALTH, "a", r1Start, 50, 10_200), List.of(7L)),               // 7을 바꾼다 → 100
        item(STRAVA, "st-a", r1Start.plusMinutes(1), 49, 10_150),                      // 방금 저장한 100과 같은 운동
        item(STRAVA, "st-r1", hoursAgo(5), 30, 5_000),                                 // 지운 7의 외부 키 → 101
        item(SHEALTH, "c", r2Start.plusMinutes(5), 20, 3_000),                         // GPS 8과 시간만 겹침
        item(SHEALTH, "a", hoursAgo(3), 30, 4_000),                                    // 같은 요청 안의 중복 키
        item(SHEALTH, "far", hoursAgo(60), 30, 4_000)));                               // → 102

    ImportWorkoutsResponse r = outcome.response();
    assertEquals(List.of(
        new ImportWorkoutsResponse.Imported(SHEALTH, "a", 100L),
        new ImportWorkoutsResponse.Imported(STRAVA, "st-r1", 101L),
        new ImportWorkoutsResponse.Imported(SHEALTH, "far", 102L)), r.imported());
    assertEquals(List.of(
        new ImportWorkoutsResponse.Skipped(SHEALTH, "bad", "INVALID_TIME_RANGE"),
        new ImportWorkoutsResponse.Skipped(STRAVA, "st-old", "DUPLICATE_EXTERNAL"),
        new ImportWorkoutsResponse.Skipped(SHEALTH, "a", "DUPLICATE_EXTERNAL")), r.skipped());
    assertEquals(2, r.conflicts().size());
    var sameAsSaved = r.conflicts().get(0);
    assertEquals("st-a", sameAsSaved.externalId());
    assertEquals("SAME_WORKOUT", sameAsSaved.reason());
    assertEquals(List.of(new ImportWorkoutsResponse.ConflictWith(
            100L, "IMPORTED", IsoTime.format(r1Start), IsoTime.format(r1Start.plusMinutes(50)), 10_200)),
        sameAsSaved.conflictWith());
    var gps = r.conflicts().get(1);
    assertEquals("c", gps.externalId());
    assertEquals("TIME_OVERLAP", gps.reason());
    assertEquals(List.of(8L), gps.conflictWith().stream()
        .map(ImportWorkoutsResponse.ConflictWith::recordId).toList());
    assertEquals(new AchievementService.Added(10_200 - 10_000 + 5_000 + 4_000, 2), outcome.added());
    verify(workoutMutationService).replaceWith(principal, 7L, 100L);

    // 조회는 요청 전체에 한 번씩. 레이스는 바꾸기 전에 풀어 잠그고, 지운 뒤 한 번 더 푼다.
    verify(workoutRepository, times(1)).findExternalKeys(eq(userId), any());
    verify(workoutRepository, times(1)).findOverlapCandidates(eq(userId), any(), any(), any());
    verify(indoorApprovalService, times(2)).activeRacesForImport(eq(userId), any());
    verify(indoorApprovalService, times(3))
        .createPendingImportApprovals(eq(userId), any(), anyInt(), any(), any());
    verify(shoeService, times(1)).startImportAttribution(userId);
    verify(shoeAttribution, times(3)).attribute(any());
    // 첫 항목(바꾸기)은 지운 뒤에 신발을 처음 풀어 누적을 세므로 다시 셀 일이 없다.
    verify(shoeAttribution, never()).recount();
  }

  // ── 입력 검증 ─────────────────────────────────────────────────────────

  @Test
  void 항목이_없거나_한도를_넘으면_요청_자체를_거절한다() {
    assertThrows(ApiException.class, () -> service.importWorkouts(principal, new ImportWorkoutsRequest(null)));
    assertThrows(ApiException.class, () -> service.importWorkouts(principal, new ImportWorkoutsRequest(List.of())));
    var it = item(SHEALTH, "x", hoursAgo(2), 30, 5_000);
    assertThrows(ApiException.class, () -> service.preview(userId,
        new ImportWorkoutsRequest(Collections.nCopies(WorkoutImportService.MAX_ITEMS + 1, it))));
  }

  @Test
  void 잘못된_항목은_그_항목만_건너뛰고_나머지는_가져온다() {
    var bad = new ImportWorkoutsRequest.Item(
        "bad", SHEALTH, "not-a-time", null, hoursAgo(1).toString(), 60, 5_000, null, null);

    var outcome = service.importWorkouts(principal, req(bad, item(SHEALTH, "ok", hoursAgo(2), 30, 5_000)));

    assertEquals("INVALID_TIME_RANGE", outcome.response().skipped().get(0).reason());
    assertEquals(1, saved.size());
  }

  private static String reasonOf(ImportWorkoutsRequest.Item raw, OffsetDateTime now) {
    try {
      WorkoutImportService.parse(raw, now);
      return "OK";
    } catch (WorkoutImportService.InvalidItem e) {
      return e.reason;
    }
  }

  @Test
  void 가져올_수_있는_기간은_90일이다() {
    OffsetDateTime now = OffsetDateTime.parse("2026-12-04T03:00:00Z");
    OffsetDateTime limit = now.minus(WorkoutImportService.MAX_AGE);
    assertEquals("OK", reasonOf(item(SHEALTH, "a", limit, 30, 5_000), now));
    assertEquals("TOO_OLD", reasonOf(item(SHEALTH, "a", limit.minusSeconds(1), 30, 5_000), now));
  }

  @Test
  void 러닝으로_볼_수_없는_페이스는_거절한다() {
    OffsetDateTime now = OffsetDateTime.parse("2026-12-04T03:00:00Z");
    OffsetDateTime start = now.minusHours(3);
    // 10km를 1,500초(150초/km)는 허용, 1,499초는 거절
    var ok = new ImportWorkoutsRequest.Item("a", SHEALTH, start.toString(), null,
        start.plusSeconds(1_500).toString(), 1_500, 10_000, null, null);
    var tooFast = new ImportWorkoutsRequest.Item("a", SHEALTH, start.toString(), null,
        start.plusSeconds(1_499).toString(), 1_499, 10_000, null, null);
    assertEquals("OK", reasonOf(ok, now));
    assertEquals("INVALID_PACE", reasonOf(tooFast, now));
    // 1km 미만은 페이스를 보지 않는다(GPS 오차가 큰 짧은 기록)
    var shortFast = new ImportWorkoutsRequest.Item("a", SHEALTH, start.toString(), null,
        start.plusSeconds(60).toString(), 60, 999, null, null);
    assertEquals("OK", reasonOf(shortFast, now));
  }

  @Test
  void 운동_시간은_시작_종료_구간을_5초까지만_넘을_수_있다() {
    OffsetDateTime now = OffsetDateTime.parse("2026-12-04T03:00:00Z");
    OffsetDateTime start = now.minusHours(3);
    String end = start.plusSeconds(1_800).toString();
    assertEquals("OK", reasonOf(new ImportWorkoutsRequest.Item(
        "a", SHEALTH, start.toString(), null, end, 1_805, 5_000, null, null), now));
    assertEquals("INVALID_DURATION", reasonOf(new ImportWorkoutsRequest.Item(
        "a", SHEALTH, start.toString(), null, end, 1_806, 5_000, null, null), now));
    // 운동 시간이 없으면 구간 길이를 쓴다
    assertEquals("OK", reasonOf(new ImportWorkoutsRequest.Item(
        "a", SHEALTH, start.toString(), null, end, null, 5_000, null, null), now));
  }

  @Test
  void 출처와_시각과_거리를_검증한다() {
    OffsetDateTime now = OffsetDateTime.parse("2026-12-04T03:00:00Z");
    OffsetDateTime start = now.minusHours(3);
    assertEquals("INVALID_EXTERNAL_APP", reasonOf(item("not a package", "a", start, 30, 5_000), now));
    assertEquals("INVALID_EXTERNAL_APP", reasonOf(item("shealth", "a", start, 30, 5_000), now));
    assertEquals("INVALID_EXTERNAL_ID", reasonOf(item(SHEALTH, " ", start, 30, 5_000), now));
    assertEquals("INVALID_EXTERNAL_ID", reasonOf(item(SHEALTH, "a\nb", start, 30, 5_000), now));
    assertEquals("INVALID_EXTERNAL_ID", reasonOf(item(SHEALTH, "x".repeat(256), start, 30, 5_000), now));
    assertEquals("INVALID_DISTANCE", reasonOf(item(SHEALTH, "a", start, 30, 0), now));
    assertEquals("INVALID_FUTURE", reasonOf(item(SHEALTH, "a", now.minusMinutes(5), 16, 2_000), now));
    assertEquals("OK", reasonOf(item(SHEALTH, "a", now.minusMinutes(5), 15, 2_000), now));
    assertEquals("INVALID_TIME_RANGE", reasonOf(new ImportWorkoutsRequest.Item(
        "a", SHEALTH, start.toString(), null, start.toString(), 1, 100, null, null), now));
    assertEquals("INVALID_CALORIES", reasonOf(new ImportWorkoutsRequest.Item(
        "a", SHEALTH, start.toString(), null, start.plusMinutes(30).toString(), 1_800, 5_000, -1, null), now));
    assertEquals("INVALID_REPLACE", reasonOf(new ImportWorkoutsRequest.Item(
        "a", SHEALTH, start.toString(), null, start.plusMinutes(30).toString(), 1_800, 5_000, null,
        java.util.Arrays.asList(1L, null)), now));
  }

  @Test
  void 기기_벽시계가_있으면_그_날짜로_기록한다() {
    OffsetDateTime start = OffsetDateTime.now(ZoneOffset.UTC).withNano(0).minusDays(2).withHour(15);
    var withLocal = new ImportWorkoutsRequest.Item("hc-1", SHEALTH, start.toString(),
        start.plusHours(9).toLocalDateTime().toString(), start.plusMinutes(30).toString(),
        1_800, 5_000, 300, null);

    service.importWorkouts(principal, req(withLocal));

    assertEquals(start.plusHours(9).toLocalDateTime(), saved.get(0).getStartedAtLocal());
    assertEquals(300, saved.get(0).getCalories());
  }

  @Test
  void 운동_저장_검증을_통과하지_못한_항목에는_부수효과가_없다() {
    var outcome = service.importWorkouts(principal, req(item(SHEALTH, "a", hoursAgo(2), 30, 0)));

    assertTrue(saved.isEmpty());
    verify(indoorApprovalService, never()).createPendingImportApprovals(any(), any(), anyInt(), any(), any());
    assertEquals("INVALID_DISTANCE", outcome.response().skipped().get(0).reason());
  }

  @Test
  void 응답의_항목_순서와_키를_유지한다() {
    ArgumentCaptor<WorkoutSession> captor = ArgumentCaptor.forClass(WorkoutSession.class);
    service.importWorkouts(principal, req(
        item(SHEALTH, "first", hoursAgo(30), 30, 5_000),
        item(SHEALTH, "second", hoursAgo(20), 30, 5_000)));
    verify(workoutRepository, times(2)).save(captor.capture());
    assertEquals(List.of("first", "second"),
        captor.getAllValues().stream().map(WorkoutSession::getExternalId).toList());
  }
}
