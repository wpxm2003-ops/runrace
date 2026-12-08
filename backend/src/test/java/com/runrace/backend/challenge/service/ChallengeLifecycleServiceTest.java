package com.runrace.backend.challenge.service;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengePrizeRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.event.ChallengeEvents.ChallengeEndedNoParticipantsEvent;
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

/**
 * 시작한 1인 레이스 정리 규칙. 페이서가 붙은 레이스는 사람 1명이어도 페이서와 겨루는 정상 레이스라
 * 지우지 않고, 기간이 끝나면 다른 레이스처럼 확정한다.
 */
@ExtendWith(MockitoExtension.class)
class ChallengeLifecycleServiceTest {
  @Mock ChallengeRepository challengeRepository;
  @Mock ChallengeMemberRepository challengeMemberRepository;
  @Mock ChallengePrizeRepository challengePrizeRepository;
  @Mock ApplicationEventPublisher eventPublisher;
  @Mock RaceFinalizationService raceFinalization;

  @InjectMocks ChallengeLifecycleService service;

  private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-05T00:00:00Z");
  private final AppUser creator = AppUser.builder().id(UUID.randomUUID()).nickname("방장").build();

  private Challenge startedRace(Integer pacerPaceSec, OffsetDateTime endAt) {
    return Challenge.builder()
        .id(7L)
        .creator(creator)
        .goalKm(BigDecimal.TEN)
        .startAt(NOW.minusHours(1))
        .endAt(endAt)
        .pacerPaceSec(pacerPaceSec)
        .build();
  }

  @Test
  void 페이서_없이_혼자_남은_레이스는_시작하면_지우고_방장에게_알린다() {
    Challenge race = startedRace(null, NOW.plusDays(2));
    when(challengeMemberRepository.countByChallengeId(7L)).thenReturn(1L);
    when(challengePrizeRepository.findImageKeysByChallengeId(7L)).thenReturn(List.of());

    assertTrue(service.deleteIfSolo(race, NOW));

    verify(challengeRepository).delete(race);
    verify(eventPublisher).publishEvent(new ChallengeEndedNoParticipantsEvent(7L, creator.getId()));
  }

  @Test
  void 페이서가_붙은_1인_레이스는_시작해도_지우지_않는다() {
    Challenge race = startedRace(450, NOW.plusDays(2));

    assertFalse(service.deleteIfSolo(race, NOW));

    verify(challengeRepository, never()).delete(any());
    verify(eventPublisher, never()).publishEvent(any());
    // 페이서는 참가자 행이 없어 인원수로는 판단할 수 없다 — 세지도 않는다.
    verify(challengeMemberRepository, never()).countByChallengeId(anyLong());
  }

  @Test
  void 두_명_이상이면_페이서가_없어도_지우지_않는다() {
    Challenge race = startedRace(null, NOW.plusDays(2));
    when(challengeMemberRepository.countByChallengeId(7L)).thenReturn(2L);

    assertFalse(service.deleteIfSolo(race, NOW));
    verify(challengeRepository, never()).delete(any());
  }

  @Test
  void 페이서_1인_레이스도_기간이_끝나면_스케줄러가_정상_확정한다() {
    Challenge race = startedRace(450, NOW.minusMinutes(1));
    when(challengeRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(race));

    service.processRaceLifecycle(7L, NOW);

    verify(challengeRepository, never()).delete(any());
    verify(raceFinalization).finalizeIfTimeEnded(race, NOW);
  }
}
