package com.runrace.backend.challenge.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.ChallengeMember;
import com.runrace.backend.challenge.dto.ChallengeWorkoutListItem;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.challenge.repository.ChallengeWorkoutRepository;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/** 공개 레이스 운동 목록 — 가져온(IMPORTED) 기록은 레이스 구성원에게만 보인다. */
@ExtendWith(MockitoExtension.class)
class ChallengeQueryServiceWorkoutListTest {
  private static final long CHALLENGE_ID = 7L;

  @Mock ChallengeRepository challengeRepository;
  @Mock ChallengeMemberRepository challengeMemberRepository;
  @Mock ChallengeWorkoutRepository challengeWorkoutRepository;
  @Mock com.runrace.backend.challenge.repository.ChallengePrizeRepository challengePrizeRepository;
  @Mock com.runrace.backend.rival.repository.RivalRepository rivalRepository;
  @Mock com.runrace.backend.crew.repository.CrewMemberRepository crewMemberRepository;
  @Mock com.runrace.backend.crew.repository.CrewRepository crewRepository;

  @InjectMocks ChallengeQueryService service;

  private final UUID memberId = UUID.randomUUID();
  private final UUID outsiderId = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    when(challengeRepository.findByIdWithDetails(CHALLENGE_ID))
        .thenReturn(Optional.of(Challenge.builder().build()));
    when(challengeWorkoutRepository.findApprovedWorkoutListItems(CHALLENGE_ID)).thenReturn(List.of(
        row("GPS", 5_000), row("INDOOR", 3_000), row("IMPORTED", 10_000)));
  }

  private static ChallengeWorkoutListItem row(String type, int distanceM) {
    return new ChallengeWorkoutListItem(
        UUID.randomUUID(), "러너", "2026-12-03T21:00:00Z", "2026-12-03T22:00:00Z",
        3600, distanceM, distanceM, type);
  }

  private static List<String> types(List<ChallengeWorkoutListItem> items) {
    return items.stream().map(ChallengeWorkoutListItem::workoutType).toList();
  }

  @Test
  void 비회원에게는_가져온_기록을_빼고_보여준다() {
    var items = service.listWorkouts(Optional.empty(), CHALLENGE_ID);

    assertEquals(List.of("GPS", "INDOOR"), types(items));
    verify(challengeMemberRepository, never()).findByChallengeIdAndUserId(any(), any());
  }

  @Test
  void 로그인했어도_레이스_구성원이_아니면_가져온_기록을_빼고_보여준다() {
    when(challengeMemberRepository.findByChallengeIdAndUserId(CHALLENGE_ID, outsiderId))
        .thenReturn(Optional.empty());

    var items = service.listWorkouts(Optional.of(outsiderId), CHALLENGE_ID);

    assertEquals(List.of("GPS", "INDOOR"), types(items));
  }

  @Test
  void 레이스_구성원에게는_가져온_기록까지_보여준다() {
    when(challengeMemberRepository.findByChallengeIdAndUserId(CHALLENGE_ID, memberId))
        .thenReturn(Optional.of(ChallengeMember.builder().build()));

    var items = service.listWorkouts(Optional.of(memberId), CHALLENGE_ID);

    assertEquals(List.of("GPS", "INDOOR", "IMPORTED"), types(items));
  }
}
