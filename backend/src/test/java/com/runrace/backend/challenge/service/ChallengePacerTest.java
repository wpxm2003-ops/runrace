package com.runrace.backend.challenge.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.ChallengeMember;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengePrizeRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.crew.repository.CrewMemberRepository;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

/**
 * 페이서 봇은 레이스 행의 값 하나일 뿐, 사용자·참가자 행을 만들지 않는다 — 그래서 참가자 수·순위·
 * 우승자·전적·푸시·운영 지표(전부 users/challenge_member를 센다)에 섞일 수 없다. 이 경계를 잠근다.
 */
@ExtendWith(MockitoExtension.class)
class ChallengePacerTest {
  @Mock AppUserRepository appUserRepository;
  @Mock ChallengeRepository challengeRepository;
  @Mock ChallengeMemberRepository challengeMemberRepository;
  @Mock ChallengePrizeRepository challengePrizeRepository;
  @Mock ApplicationEventPublisher eventPublisher;
  @Mock CrewMemberRepository crewMemberRepository;
  @Mock ActivityHistoryService activityHistoryService;

  @InjectMocks ChallengeService service;

  private final UUID ownerId = UUID.randomUUID();
  private final AuthPrincipal owner = new AuthPrincipal(ownerId, "uid");
  private final OffsetDateTime start = OffsetDateTime.now().plusDays(1);
  private final OffsetDateTime end = start.plusDays(2);

  private AppUser ownerUser() {
    return AppUser.builder().id(ownerId).nickname("owner").build();
  }

  private void stubCreate() {
    when(appUserRepository.getRequiredActiveForUpdate(ownerId)).thenReturn(ownerUser());
    when(challengeRepository.save(any(Challenge.class))).thenAnswer(inv -> inv.getArgument(0));
  }

  @Test void 페이서를_골라_만들면_레이스에_페이스만_저장되고_참가자는_방장_1명뿐() {
    stubCreate();

    Challenge saved = service.createRoom(
        owner, "주말 10km", BigDecimal.TEN, 10, start, end, "ko", null, false, 390);

    assertEquals(390, saved.getPacerPaceSec());
    ArgumentCaptor<ChallengeMember> member = ArgumentCaptor.forClass(ChallengeMember.class);
    verify(challengeMemberRepository, times(1)).save(member.capture());
    assertEquals(ownerId, member.getValue().getUser().getId());
    // 봇 사용자 행을 만들지 않는다 — 가입자·활성 사용자 집계에 잡힐 수 없다.
    verify(appUserRepository, never()).save(any());
  }

  @Test void 페이서를_안_고르면_없음() {
    stubCreate();
    assertNull(service.createRoom(
        owner, "t", BigDecimal.TEN, 10, start, end, "ko", null, false, 0).getPacerPaceSec());
  }

  @Test void 구버전_요청처럼_페이서_필드가_없으면_없음() {
    stubCreate();
    assertNull(service.createRoom(
        owner, "t", BigDecimal.TEN, 10, start, end, "ko", null, false, null).getPacerPaceSec());
  }

  @Test void 목록에_없는_페이스면_저장_전에_400() {
    ApiException ex = assertThrows(ApiException.class, () -> service.createRoom(
        owner, "t", BigDecimal.TEN, 10, start, end, "ko", null, false, 200));
    assertEquals("invalid_pacer_pace", ex.code());
    verify(challengeRepository, never()).save(any());
  }

  @Test void 공개_온램프_레이스에는_페이서_없음() {
    UUID operatorId = UUID.randomUUID();
    when(appUserRepository.getRequired(operatorId))
        .thenReturn(AppUser.builder().id(operatorId).build());
    when(challengeRepository.save(any(Challenge.class))).thenAnswer(inv -> inv.getArgument(0));

    Challenge saved = service.createOfficialRace(
        operatorId, "주말 아무나 레이스", BigDecimal.TEN, 50, start, end, "ko");

    assertNull(saved.getPacerPaceSec());
    ArgumentCaptor<ChallengeMember> member = ArgumentCaptor.forClass(ChallengeMember.class);
    verify(challengeMemberRepository).save(member.capture());
    assertEquals(operatorId, member.getValue().getUser().getId());
  }

  private Challenge existing(Integer pace) {
    return Challenge.builder()
        .id(1L)
        .creator(ownerUser())
        .startAt(start)
        .endAt(end)
        .goalKm(BigDecimal.TEN)
        .maxMembers(10)
        .pacerPaceSec(pace)
        .build();
  }

  @Test void 수정_요청에_페이서가_없으면_그대로_둔다() {
    Challenge c = existing(450);
    when(challengeRepository.getRequiredForUpdate(1L)).thenReturn(c);
    when(challengeMemberRepository.countByChallengeId(1L)).thenReturn(1L);

    service.updateRoom(owner, 1L, "t", BigDecimal.TEN, 10, start, end, null, null);

    assertEquals(450, c.getPacerPaceSec());
  }

  @Test void 수정에서_0이면_떼고_값이면_바꾼다() {
    Challenge c = existing(450);
    when(challengeRepository.getRequiredForUpdate(1L)).thenReturn(c);
    when(challengeMemberRepository.countByChallengeId(1L)).thenReturn(1L);

    service.updateRoom(owner, 1L, "t", BigDecimal.TEN, 10, start, end, null, 0);
    assertNull(c.getPacerPaceSec());

    service.updateRoom(owner, 1L, "t", BigDecimal.TEN, 10, start, end, null, 330);
    assertEquals(330, c.getPacerPaceSec());
  }

  @Test void 수정에서_잘못된_페이스면_400이고_기존_값_유지() {
    Challenge c = existing(450);
    when(challengeRepository.getRequiredForUpdate(1L)).thenReturn(c);
    when(challengeMemberRepository.countByChallengeId(1L)).thenReturn(1L);

    assertThrows(ApiException.class,
        () -> service.updateRoom(owner, 1L, "바뀐제목", BigDecimal.TEN, 10, start, end, null, 7));
    assertEquals(450, c.getPacerPaceSec());
    verify(challengeRepository, never()).save(any());
  }
}
