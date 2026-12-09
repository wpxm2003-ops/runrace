package com.runrace.backend.challenge.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.runrace.backend.challenge.domain.ApprovalStatus;
import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.ChallengeMember;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import com.runrace.backend.challenge.domain.IndoorRunApproval;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.challenge.repository.ChallengeWorkoutRepository;
import com.runrace.backend.challenge.repository.IndoorRunApprovalRepository;
import com.runrace.backend.event.WorkoutEvents;
import com.runrace.backend.user.domain.AppUser;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

/** 실내러닝 승인 핵심 규칙(전원 승인 판정·거리 1회 반영 멱등성) 회귀 잠금. */
@ExtendWith(MockitoExtension.class)
class IndoorApprovalServiceTest {

  @Mock ChallengeMemberRepository challengeMemberRepository;
  @Mock ChallengeRepository challengeRepository;
  @Mock ChallengeWorkoutRepository challengeWorkoutRepository;
  @Mock IndoorRunApprovalRepository indoorRunApprovalRepository;
  @Mock ChallengeProgressService challengeProgressService;
  @Mock ApplicationEventPublisher eventPublisher;

  @InjectMocks IndoorApprovalService service;

  private static AppUser user(String nick) {
    return AppUser.builder().id(UUID.randomUUID()).nickname(nick).build();
  }

  private static IndoorRunApproval approval(Boolean approved) {
    return IndoorRunApproval.builder().approved(approved).build();
  }

  private static ChallengeWorkout cw(long id, ApprovalStatus status, Challenge c, AppUser u) {
    return ChallengeWorkout.builder()
        .id(id)
        .challenge(c)
        .user(u)
        .appliedDistanceM(5000)
        .approvalStatus(status)
        .build();
  }

  private static ChallengeWorkout pendingWith(
      Challenge c, AppUser u, com.runrace.backend.workout.domain.WorkoutSession ws) {
    return ChallengeWorkout.builder()
        .id(1L)
        .challenge(c)
        .user(u)
        .workoutSession(ws)
        .appliedDistanceM(5000)
        .approvalStatus(ApprovalStatus.PENDING)
        .build();
  }

  @Test
  void 전원_승인이면_isFullyApproved_true() {
    when(indoorRunApprovalRepository.findAllByChallengeWorkoutId(1L))
        .thenReturn(List.of(approval(true), approval(true)));
    assertTrue(service.isFullyApproved(1L));
  }

  @Test
  void 하나라도_미투표_또는_거부면_false() {
    when(indoorRunApprovalRepository.findAllByChallengeWorkoutId(1L))
        .thenReturn(List.of(approval(true), approval(null)));
    assertFalse(service.isFullyApproved(1L));

    when(indoorRunApprovalRepository.findAllByChallengeWorkoutId(2L))
        .thenReturn(List.of(approval(false)));
    assertFalse(service.isFullyApproved(2L));
  }

  @Test
  void 승인_적용시_거리_반영_1회_및_이벤트_발행() {
    AppUser u = user("runner");
    Challenge c = Challenge.builder().id(10L).goalKm(BigDecimal.valueOf(10)).build();
    ChallengeWorkout pending = cw(1L, ApprovalStatus.PENDING, c, u);
    when(challengeWorkoutRepository.findById(1L)).thenReturn(Optional.of(pending));
    when(challengeRepository.getRequiredForUpdate(10L)).thenReturn(c);

    service.applyApprovedIndoorRun(1L);

    assertEquals(ApprovalStatus.APPROVED, pending.getApprovalStatus());
    // 5000m → 5km 거리 반영이 정확히 1번
    verify(challengeProgressService)
        .applyDistanceToMember(eq(10L), eq(u.getId()), any(BigDecimal.class), any());
    verify(eventPublisher).publishEvent(any(WorkoutEvents.IndoorRunApprovedEvent.class));
  }

  /** 가져온 기록은 레이스 목록에 개별 행으로 나가지 않지만, 승인되면 누적 거리(합계)에는 반영된다. */
  @Test
  void 가져온_기록도_승인되면_레이스_누적_거리에_반영된다() {
    AppUser u = user("runner");
    Challenge c = Challenge.builder().id(10L).goalKm(BigDecimal.valueOf(10)).build();
    ChallengeWorkout pending = pendingWith(c, u, com.runrace.backend.workout.domain.WorkoutSession.builder()
        .id(55L).user(u).workoutType(com.runrace.backend.workout.domain.WorkoutType.IMPORTED).build());
    when(challengeWorkoutRepository.findById(1L)).thenReturn(Optional.of(pending));
    when(challengeRepository.getRequiredForUpdate(10L)).thenReturn(c);

    service.applyApprovedIndoorRun(1L);

    assertEquals(ApprovalStatus.APPROVED, pending.getApprovalStatus());
    verify(challengeProgressService)
        .applyDistanceToMember(eq(10L), eq(u.getId()), any(BigDecimal.class), any());
  }

  /** 승인 카드(대기 목록)는 구성원에게 거리·시간·출처 앱까지 보인다. */
  @Test
  void 승인_카드는_구성원에게_가져온_기록의_거리_시간_출처앱을_보여준다() {
    AppUser submitter = user("runner");
    AppUser viewer = user("member");
    Challenge c = Challenge.builder().id(10L).build();
    ChallengeWorkout pending = pendingWith(c, submitter, com.runrace.backend.workout.domain.WorkoutSession.builder()
        .id(55L).user(submitter).distanceM(8_000).durationSec(2_700)
        .imageUrl("https://cdn.example/old.jpg")
        .startedAt(OffsetDateTime.parse("2026-12-03T21:00:00Z"))
        .workoutType(com.runrace.backend.workout.domain.WorkoutType.IMPORTED)
        .externalApp("com.sec.android.app.shealth").build());
    when(challengeMemberRepository.findByChallengeIdAndUserId(10L, viewer.getId()))
        .thenReturn(Optional.of(ChallengeMember.builder().build()));
    when(challengeWorkoutRepository.findAllByChallengeIdAndApprovalStatus(10L, ApprovalStatus.PENDING))
        .thenReturn(List.of(pending));

    var cards = service.getPendingApprovals(10L, viewer.getId());

    assertEquals(1, cards.size());
    assertEquals("IMPORTED", cards.get(0).workoutType());
    assertEquals(8_000, cards.get(0).distanceM());
    assertEquals(2_700, cards.get(0).durationSec());
    assertEquals("com.sec.android.app.shealth", cards.get(0).externalApp());
    // 방침에 없는 항목(시작 시각·페이스)은 내려주지 않는다.
    org.junit.jupiter.api.Assertions.assertNull(cards.get(0).startedAt());
    org.junit.jupiter.api.Assertions.assertNull(cards.get(0).avgPaceSecPerKm());
    org.junit.jupiter.api.Assertions.assertNull(cards.get(0).imageUrl());
  }

  /** 반려 카드는 닉네임·거리·앱·반려한 구성원만 — 가져온 기록의 시작 시각·운동 시간은 비운다. */
  @Test
  void 반려_카드는_가져온_기록의_시작시각과_운동시간을_내려주지_않는다() {
    AppUser submitter = user("runner");
    AppUser viewer = user("member");
    Challenge c = Challenge.builder().id(10L).build();
    ChallengeWorkout rejected = pendingWith(c, submitter, com.runrace.backend.workout.domain.WorkoutSession.builder()
        .id(56L).user(submitter).distanceM(8_000).durationSec(2_700).avgPaceSecPerKm(337)
        .startedAt(OffsetDateTime.parse("2026-12-03T21:00:00Z"))
        .workoutType(com.runrace.backend.workout.domain.WorkoutType.IMPORTED)
        .externalApp("com.sec.android.app.shealth").build());
    when(challengeMemberRepository.findByChallengeIdAndUserId(10L, viewer.getId()))
        .thenReturn(Optional.of(ChallengeMember.builder().build()));
    when(challengeWorkoutRepository.findAllByChallengeIdAndApprovalStatus(10L, ApprovalStatus.REJECTED))
        .thenReturn(List.of(rejected));

    var cards = service.getRejectedApprovals(10L, viewer.getId());

    assertEquals(1, cards.size());
    assertEquals(8_000, cards.get(0).distanceM());
    assertEquals("com.sec.android.app.shealth", cards.get(0).externalApp());
    org.junit.jupiter.api.Assertions.assertNull(cards.get(0).durationSec());
    org.junit.jupiter.api.Assertions.assertNull(cards.get(0).startedAt());
  }

  /** 실내런 카드는 예전과 같은 항목을 내려준다. */
  @Test
  void 실내런_승인_카드는_시작시각과_페이스를_그대로_내려준다() {
    AppUser submitter = user("runner");
    AppUser viewer = user("member");
    Challenge c = Challenge.builder().id(10L).build();
    ChallengeWorkout pending = pendingWith(c, submitter, com.runrace.backend.workout.domain.WorkoutSession.builder()
        .id(57L).user(submitter).distanceM(5_000).durationSec(1_800).avgPaceSecPerKm(360)
        .startedAt(OffsetDateTime.parse("2026-12-03T21:00:00Z"))
        .workoutType(com.runrace.backend.workout.domain.WorkoutType.INDOOR).build());
    when(challengeMemberRepository.findByChallengeIdAndUserId(10L, viewer.getId()))
        .thenReturn(Optional.of(ChallengeMember.builder().build()));
    when(challengeWorkoutRepository.findAllByChallengeIdAndApprovalStatus(10L, ApprovalStatus.PENDING))
        .thenReturn(List.of(pending));

    var cards = service.getPendingApprovals(10L, viewer.getId());

    assertEquals(Integer.valueOf(360), cards.get(0).avgPaceSecPerKm());
    org.junit.jupiter.api.Assertions.assertNotNull(cards.get(0).startedAt());
  }

  @Test
  void 승인_카드는_비구성원에게_403() {
    UUID outsider = UUID.randomUUID();
    when(challengeMemberRepository.findByChallengeIdAndUserId(10L, outsider)).thenReturn(Optional.empty());

    var e = org.junit.jupiter.api.Assertions.assertThrows(
        com.runrace.backend.common.ApiException.class, () -> service.getPendingApprovals(10L, outsider));

    assertEquals(org.springframework.http.HttpStatus.FORBIDDEN, e.status());
    verify(challengeWorkoutRepository, never()).findAllByChallengeIdAndApprovalStatus(any(), any());
  }

  @Test
  void 레이스가_종료됐으면_거리를_반영하지_않고_REJECTED로_닫는다() {
    AppUser u = user("runner");
    Challenge c = Challenge.builder()
        .id(10L)
        .goalKm(BigDecimal.valueOf(10))
        .endAt(OffsetDateTime.now().minusMinutes(1))
        .build();
    ChallengeWorkout pending = cw(1L, ApprovalStatus.PENDING, c, u);
    when(challengeWorkoutRepository.findById(1L)).thenReturn(Optional.of(pending));
    when(challengeRepository.getRequiredForUpdate(10L)).thenReturn(c);

    service.applyApprovedIndoorRun(1L);

    assertEquals(ApprovalStatus.REJECTED, pending.getApprovalStatus());
    verify(challengeWorkoutRepository).save(pending);
    verifyNoInteractions(challengeProgressService);
    verify(eventPublisher, never()).publishEvent(any(WorkoutEvents.IndoorRunApprovedEvent.class));
  }

  @Test
  void 이미_APPROVED면_멱등_재반영_없음() {
    Challenge c = Challenge.builder().id(10L).goalKm(BigDecimal.valueOf(10)).build();
    ChallengeWorkout already = cw(1L, ApprovalStatus.APPROVED, c, user("runner"));
    when(challengeWorkoutRepository.findById(1L)).thenReturn(Optional.of(already));

    service.applyApprovedIndoorRun(1L);

    // 거리 재반영·이벤트 전부 없어야 함(이중 반영 방지)
    verifyNoInteractions(challengeProgressService);
    verify(eventPublisher, never()).publishEvent(any());
  }

  // ── 가져온(Health Connect) 기록의 레이스 반영 구간 ────────────────────────────

  private static final OffsetDateTime RACE_START = OffsetDateTime.parse("2026-12-01T00:00:00Z");
  private static final OffsetDateTime JOINED = OffsetDateTime.parse("2026-12-02T09:00:00Z");
  private static final OffsetDateTime RACE_END = OffsetDateTime.parse("2026-12-10T00:00:00Z");

  private static ChallengeMember member(Challenge c, AppUser u, OffsetDateTime joinedAt) {
    return ChallengeMember.builder().challenge(c).user(u).joinedAt(joinedAt)
        .totalKm(BigDecimal.ZERO).build();
  }

  private static com.runrace.backend.workout.domain.WorkoutSession importedAt(OffsetDateTime start) {
    return com.runrace.backend.workout.domain.WorkoutSession.builder()
        .id(77L)
        .workoutType(com.runrace.backend.workout.domain.WorkoutType.IMPORTED)
        .startedAt(start)
        .endedAt(start.plusMinutes(30))
        .distanceM(5000)
        .build();
  }

  private static Challenge race() {
    return Challenge.builder().id(10L).goalKm(BigDecimal.TEN)
        .startAt(RACE_START).endAt(RACE_END).build();
  }

  @Test
  void 가져온_기록은_레이스_시작과_참가_이후에_시작해야_반영구간이다() {
    Challenge c = race();
    AppUser u = user("runner");
    ChallengeMember m = member(c, u, JOINED);

    assertFalse(IndoorApprovalService.startedWithinRaceWindow(importedAt(JOINED.minusSeconds(1)), m));
    assertTrue(IndoorApprovalService.startedWithinRaceWindow(importedAt(JOINED), m));
    assertTrue(IndoorApprovalService.startedWithinRaceWindow(importedAt(RACE_END.minusSeconds(1)), m));
    assertFalse(IndoorApprovalService.startedWithinRaceWindow(importedAt(RACE_END), m));

    // 참가 시각이 없는 옛 멤버 행은 레이스 시작이 하한이다.
    ChallengeMember legacy = member(c, u, null);
    assertFalse(IndoorApprovalService.startedWithinRaceWindow(importedAt(RACE_START.minusSeconds(1)), legacy));
    assertTrue(IndoorApprovalService.startedWithinRaceWindow(importedAt(RACE_START), legacy));

    // 종료 시각 없는 레이스는 상한이 없다.
    Challenge open = Challenge.builder().id(11L).goalKm(BigDecimal.TEN).startAt(RACE_START).build();
    assertTrue(IndoorApprovalService.startedWithinRaceWindow(
        importedAt(RACE_END.plusDays(30)), member(open, u, null)));
  }

  /** 가져오기 테스트용 진행 중 레이스 — 벽시계와 상관없이 지금 진행 중이다. */
  private static Challenge ongoingRace() {
    return Challenge.builder().id(10L).goalKm(BigDecimal.TEN)
        .startAt(RACE_START).endAt(OffsetDateTime.now().plusDays(30)).build();
  }

  /** 가져오기 요청에서 activeRacesForImport로 한 번 푼 목록. */
  private static List<ChallengeProgressService.ActiveMembership> resolved(
      ChallengeMember me, List<ChallengeMember> all) {
    return List.of(new ChallengeProgressService.ActiveMembership(me, all));
  }

  @SuppressWarnings("unchecked")
  private void givenActiveMembers(UUID userId, ChallengeMember me, List<ChallengeMember> all) {
    org.mockito.Mockito.doAnswer(inv -> {
      java.util.function.BiConsumer<ChallengeMember, List<ChallengeMember>> body = inv.getArgument(2);
      body.accept(me, all);
      return null;
    }).when(challengeProgressService).forEachActiveChallengeMember(eq(userId), any(), any());
  }

  /**
   * 투표자 없음: 승인 없이 바로 거리까지 반영한다. 예전에는 먼저 APPROVED로 바꾼 뒤
   * PENDING만 처리하는 반영 함수를 불러 거리가 빠졌다.
   *
   * <p>페이서와 겨루는 1인 레이스(사람은 나뿐)가 이 경로다. 페이서 없는 1인 레이스는 활성 레이스를
   * 풀 때 먼저 지운다(ChallengeProgressServiceTest의 deleteIfSolo 경로).
   */
  @Test
  void 투표자가_없으면_바로_승인하고_거리까지_반영한다() {
    AppUser me = user("me");
    Challenge open = Challenge.builder().id(11L).goalKm(BigDecimal.TEN).pacerPaceSec(450)
        .startAt(RACE_START).endAt(OffsetDateTime.now().plusDays(30)).build();
    ChallengeMember mine = member(open, me, JOINED);
    java.util.concurrent.atomic.AtomicReference<ChallengeWorkout> saved = new java.util.concurrent.atomic.AtomicReference<>();
    when(challengeWorkoutRepository.save(any())).thenAnswer(inv -> {
      ChallengeWorkout cw = inv.getArgument(0);
      if (cw.getId() == null) org.springframework.test.util.ReflectionTestUtils.setField(cw, "id", 500L);
      saved.set(cw);
      return cw;
    });
    when(challengeWorkoutRepository.findById(500L)).thenAnswer(inv -> Optional.of(saved.get()));
    when(challengeRepository.getRequiredForUpdate(11L)).thenReturn(open);

    var requests = new IndoorApprovalService.ImportApprovalRequests();
    service.createPendingImportApprovals(
        me.getId(), importedAt(JOINED.plusHours(1)), 5000, resolved(mine, List.of(mine)), requests);
    service.publishImportApprovalRequests(me.getId(), requests);

    // 바로 반영됐으니 승인 요청 푸시는 없다.
    verify(eventPublisher, never()).publishEvent(any(WorkoutEvents.ImportApprovalsRequestedEvent.class));
    assertEquals(ApprovalStatus.APPROVED, saved.get().getApprovalStatus());
    verify(challengeProgressService)
        .applyDistanceToMember(eq(11L), eq(me.getId()), any(BigDecimal.class), any());
  }

  @Test
  void 참가_전에_뛴_운동을_가져오면_승인_대기를_만들지_않는다() {
    AppUser me = user("me");
    Challenge c = ongoingRace();
    ChallengeMember mine = member(c, me, JOINED);

    service.createPendingImportApprovals(me.getId(), importedAt(JOINED.minusHours(1)), 5000,
        resolved(mine, List.of(mine)), new IndoorApprovalService.ImportApprovalRequests());

    verify(challengeWorkoutRepository, never()).save(any());
    verifyNoInteractions(eventPublisher);
  }

  @Test
  void 참가_후에_뛴_운동을_가져오면_가져온_기록용_승인_요청을_보낸다() {
    AppUser me = user("me");
    AppUser friend = user("friend");
    Challenge c = ongoingRace();
    ChallengeMember mine = member(c, me, JOINED);
    when(challengeWorkoutRepository.save(any())).thenAnswer(inv -> {
      ChallengeWorkout saved = inv.getArgument(0);
      return ChallengeWorkout.builder().id(5L).challenge(saved.getChallenge())
          .user(saved.getUser()).appliedDistanceM(saved.getAppliedDistanceM())
          .approvalStatus(saved.getApprovalStatus()).build();
    });

    var requests = new IndoorApprovalService.ImportApprovalRequests();
    service.createPendingImportApprovals(me.getId(), importedAt(JOINED.plusHours(1)), 5000,
        resolved(mine, List.of(mine, member(c, friend, JOINED))), requests);

    // 항목마다 바로 보내지 않고 모았다가, 호출자가 저장을 마친 뒤 레이스당 한 번 보낸다.
    verifyNoInteractions(eventPublisher);
    service.publishImportApprovalRequests(me.getId(), requests);

    var captor = org.mockito.ArgumentCaptor.forClass(WorkoutEvents.ImportApprovalsRequestedEvent.class);
    verify(eventPublisher).publishEvent(captor.capture());
    assertEquals(new WorkoutEvents.ImportApprovalsRequestedEvent(
        10L, me.getId(), List.of(friend.getId()), "me", 1), captor.getValue());
  }

  /**
   * 30일 백필처럼 같은 레이스에 여러 건을 가져오면 투표자에게 푸시를 레이스당 한 번만 보낸다. 투표자는
   * 합집합이다 — 바꾸기로 진행 중 레이스를 다시 풀면 그 사이 들어온 구성원도 투표자가 된다.
   */
  @Test
  void 같은_레이스에_여러_건을_가져오면_승인_요청은_레이스당_한_건이다() {
    AppUser me = user("me");
    AppUser friend = user("friend");
    AppUser newcomer = user("newcomer");
    Challenge c = ongoingRace();
    Challenge other = Challenge.builder().id(20L).goalKm(BigDecimal.TEN)
        .startAt(RACE_START).endAt(OffsetDateTime.now().plusDays(30)).build();
    ChallengeMember mine = member(c, me, JOINED);
    ChallengeMember mineInOther = member(other, me, JOINED);
    when(challengeWorkoutRepository.save(any())).thenAnswer(inv -> {
      ChallengeWorkout saved = inv.getArgument(0);
      return ChallengeWorkout.builder().id(5L).challenge(saved.getChallenge())
          .user(saved.getUser()).appliedDistanceM(saved.getAppliedDistanceM())
          .approvalStatus(saved.getApprovalStatus()).build();
    });
    var requests = new IndoorApprovalService.ImportApprovalRequests();

    service.createPendingImportApprovals(me.getId(), importedAt(JOINED.plusHours(1)), 5000, List.of(
        new ChallengeProgressService.ActiveMembership(mine, List.of(mine, member(c, friend, JOINED))),
        new ChallengeProgressService.ActiveMembership(
            mineInOther, List.of(mineInOther, member(other, friend, JOINED)))), requests);
    service.createPendingImportApprovals(me.getId(), importedAt(JOINED.plusHours(5)), 3000, List.of(
        new ChallengeProgressService.ActiveMembership(mine, List.of(
            mine, member(c, friend, JOINED), member(c, newcomer, JOINED.plusHours(2))))), requests);
    service.publishImportApprovalRequests(me.getId(), requests);

    var captor = org.mockito.ArgumentCaptor.forClass(WorkoutEvents.ImportApprovalsRequestedEvent.class);
    verify(eventPublisher, org.mockito.Mockito.times(2)).publishEvent(captor.capture());
    assertEquals(List.of(
            new WorkoutEvents.ImportApprovalsRequestedEvent(
                10L, me.getId(), List.of(friend.getId(), newcomer.getId()), "me", 2),
            new WorkoutEvents.ImportApprovalsRequestedEvent(
                20L, me.getId(), List.of(friend.getId()), "me", 1)),
        captor.getAllValues());
  }

  /**
   * 가져오기는 진행 중 레이스를 요청당 한 번만 푼다. 그 사이 앞 항목이 바로 반영돼(페이서 1인 레이스)
   * 완주했거나 레이스가 끝났으면, 항목마다 다시 조회하던 때처럼 그 레이스는 건너뛴다.
   */
  @Test
  void 같은_요청의_앞_항목으로_완주했거나_끝난_레이스는_건너뛴다() {
    AppUser me = user("me");
    Challenge finishedRace = ongoingRace();
    ChallengeMember finished = member(finishedRace, me, JOINED);
    finished.markFinished(OffsetDateTime.now());
    Challenge endedRace = Challenge.builder().id(12L).goalKm(BigDecimal.TEN)
        .startAt(RACE_START).endAt(OffsetDateTime.now().plusDays(30)).build();
    endedRace.end();
    ChallengeMember inEnded = member(endedRace, me, JOINED);

    service.createPendingImportApprovals(me.getId(), importedAt(JOINED.plusHours(1)), 5000, List.of(
        new ChallengeProgressService.ActiveMembership(finished, List.of(finished)),
        new ChallengeProgressService.ActiveMembership(inEnded, List.of(inEnded))),
        new IndoorApprovalService.ImportApprovalRequests());

    verify(challengeWorkoutRepository, never()).save(any());
    verifyNoInteractions(eventPublisher);
  }

  @Test
  void 실내런은_레이스마다_바로_실내런_승인_요청을_보낸다() {
    AppUser me = user("me");
    AppUser friend = user("friend");
    Challenge c = race();
    // 실내런은 기존 동작 그대로 — 시작 시각으로 반영 구간을 거르지 않는다.
    ChallengeMember mine = member(c, me, JOINED);
    givenActiveMembers(me.getId(), mine, List.of(mine, member(c, friend, JOINED)));
    when(challengeWorkoutRepository.save(any())).thenAnswer(inv -> {
      ChallengeWorkout saved = inv.getArgument(0);
      return ChallengeWorkout.builder().id(6L).challenge(saved.getChallenge())
          .user(saved.getUser()).appliedDistanceM(saved.getAppliedDistanceM())
          .approvalStatus(saved.getApprovalStatus()).build();
    });

    service.createPendingIndoorApprovals(me.getId(), importedAt(JOINED.minusHours(1)), 5000);

    var captor = org.mockito.ArgumentCaptor.forClass(WorkoutEvents.IndoorRunPendingApprovalEvent.class);
    verify(eventPublisher).publishEvent(captor.capture());
    assertEquals(new WorkoutEvents.IndoorRunPendingApprovalEvent(
        6L, 10L, me.getId(), List.of(friend.getId()), "me"), captor.getValue());
  }
}
