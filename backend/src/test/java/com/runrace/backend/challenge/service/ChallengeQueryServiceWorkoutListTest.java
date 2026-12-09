package com.runrace.backend.challenge.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.when;

import com.runrace.backend.challenge.domain.Challenge;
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

/**
 * 레이스 운동 목록 — 가져온(IMPORTED) 기록은 구성원·비구성원·익명 누구에게도 개별 행으로 나가지 않는다.
 * 목록은 보는 사람을 받지 않으므로(공개 경로, 인증 불필요) 세 경우 모두 같은 응답이다.
 */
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

  @BeforeEach
  void setUp() {
    when(challengeRepository.findByIdWithDetails(CHALLENGE_ID))
        .thenReturn(Optional.of(Challenge.builder().build()));
    // 쿼리가 IMPORTED를 빼도 서비스가 한 번 더 거르는지 보려고 일부러 섞어 돌려준다.
    when(challengeWorkoutRepository.findApprovedNonImportedWorkoutListItems(CHALLENGE_ID))
        .thenReturn(List.of(
            row("GPS", 5_000), row("IMPORTED", 10_000), row("INDOOR", 3_000), row("IMPORTED", 4_000)));
  }

  private static ChallengeWorkoutListItem row(String type, int distanceM) {
    return new ChallengeWorkoutListItem(
        UUID.randomUUID(), "러너", "2026-12-03T21:00:00Z", "2026-12-03T22:00:00Z",
        3600, distanceM, type);
  }

  @Test
  void 가져온_기록은_목록에_없다_GPS와_실내만_보인다() {
    var items = service.listWorkouts(CHALLENGE_ID);

    assertEquals(
        List.of("GPS", "INDOOR"), items.stream().map(ChallengeWorkoutListItem::workoutType).toList());
  }

  @Test
  void 구성원_조회를_하지_않는다_보는_사람에_따라_달라지지_않는다() {
    service.listWorkouts(CHALLENGE_ID);

    org.mockito.Mockito.verifyNoInteractions(challengeMemberRepository);
  }
}
