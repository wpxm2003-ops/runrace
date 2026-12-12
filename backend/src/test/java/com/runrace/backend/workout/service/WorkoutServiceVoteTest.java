package com.runrace.backend.workout.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.domain.ApprovalStatus;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import com.runrace.backend.challenge.domain.IndoorRunApproval;
import com.runrace.backend.challenge.repository.ChallengeWorkoutRepository;
import com.runrace.backend.challenge.repository.IndoorRunApprovalRepository;
import com.runrace.backend.challenge.service.IndoorApprovalService;
import com.runrace.backend.common.ApiException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/** 실내러닝 투표 플로우(중복투표 차단·거부 미반영·전원승인 시 1회 반영) 회귀 잠금. */
@ExtendWith(MockitoExtension.class)
class WorkoutServiceVoteTest {

  @Mock IndoorApprovalService indoorApprovalService;
  @Mock ChallengeWorkoutRepository challengeWorkoutRepository;
  @Mock IndoorRunApprovalRepository indoorRunApprovalRepository;
  @InjectMocks IndoorRunVoteService service;

  private static final long WORKOUT_ID = 100L;
  private final AuthPrincipal principal = new AuthPrincipal(UUID.randomUUID(), "fuid");

  private ChallengeWorkout pendingCw() {
    return ChallengeWorkout.builder().id(1L).approvalStatus(ApprovalStatus.PENDING).build();
  }

  private IndoorRunApproval myVote(Boolean approved) {
    return IndoorRunApproval.builder().approved(approved).build();
  }

  @Test
  void 대기중인_승인이_없으면_예외() {
    assertEquals("no_pending_approval",
        assertThrows(ApiException.class, () -> service.vote(principal, WORKOUT_ID, true)).code());
  }

  @Test
  void 투표권이_없으면_예외() {
    when(challengeWorkoutRepository.existsByWorkoutSessionIdAndApprovalStatus(WORKOUT_ID, ApprovalStatus.PENDING))
        .thenReturn(true);
    assertEquals("not_a_voter",
        assertThrows(ApiException.class, () -> service.vote(principal, WORKOUT_ID, true)).code());
    verify(challengeWorkoutRepository, never()).findAllByWorkoutSessionIdForUpdate(WORKOUT_ID);
  }

  @Test
  void 이미_투표했으면_예외() {
    allowVoting();
    when(challengeWorkoutRepository.findAllByWorkoutSessionIdForUpdate(WORKOUT_ID))
        .thenReturn(List.of(pendingCw()));
    when(indoorRunApprovalRepository.findByChallengeWorkoutIdAndVoterId(1L, principal.userId()))
        .thenReturn(Optional.of(myVote(true))); // approved != null
    assertThrows(ApiException.class, () -> service.vote(principal, WORKOUT_ID, true));
  }

  @Test
  void 거부하면_REJECTED_전이_거리반영_없음() {
    allowVoting();
    ChallengeWorkout cw = pendingCw();
    IndoorRunApproval vote = myVote(null);
    when(challengeWorkoutRepository.findAllByWorkoutSessionIdForUpdate(WORKOUT_ID))
        .thenReturn(List.of(cw));
    when(indoorRunApprovalRepository.findByChallengeWorkoutIdAndVoterId(1L, principal.userId()))
        .thenReturn(Optional.of(vote));

    service.vote(principal, WORKOUT_ID, false);

    assertEquals(Boolean.FALSE, vote.getApproved());
    assertEquals(ApprovalStatus.REJECTED, cw.getApprovalStatus());
    verify(indoorRunApprovalRepository).save(vote);
    verify(challengeWorkoutRepository).save(cw);
    verify(indoorApprovalService, never()).applyApprovedIndoorRun(anyLong());
  }

  @Test
  void 승인했지만_전원승인_아니면_반영_없음() {
    allowVoting();
    ChallengeWorkout cw = pendingCw();
    when(challengeWorkoutRepository.findAllByWorkoutSessionIdForUpdate(WORKOUT_ID))
        .thenReturn(List.of(cw));
    when(indoorRunApprovalRepository.findByChallengeWorkoutIdAndVoterId(1L, principal.userId()))
        .thenReturn(Optional.of(myVote(null)));
    when(indoorApprovalService.isFullyApproved(1L)).thenReturn(false);

    service.vote(principal, WORKOUT_ID, true);

    verify(indoorApprovalService, never()).applyApprovedIndoorRun(anyLong());
  }

  @Test
  void 전원승인_충족시_거리반영_위임() {
    allowVoting();
    ChallengeWorkout cw = pendingCw();
    when(challengeWorkoutRepository.findAllByWorkoutSessionIdForUpdate(WORKOUT_ID))
        .thenReturn(List.of(cw));
    when(indoorRunApprovalRepository.findByChallengeWorkoutIdAndVoterId(1L, principal.userId()))
        .thenReturn(Optional.of(myVote(null)));
    when(indoorApprovalService.isFullyApproved(1L)).thenReturn(true);

    service.vote(principal, WORKOUT_ID, true);

    verify(indoorApprovalService).applyApprovedIndoorRun(1L);
  }

  @Test
  void 조회는_잠금_버전을_쓴다() {
    allowVoting();
    ChallengeWorkout cw = pendingCw();
    when(challengeWorkoutRepository.findAllByWorkoutSessionIdForUpdate(WORKOUT_ID))
        .thenReturn(List.of(cw));
    when(indoorRunApprovalRepository.findByChallengeWorkoutIdAndVoterId(1L, principal.userId()))
        .thenReturn(Optional.of(myVote(null)));
    when(indoorApprovalService.isFullyApproved(1L)).thenReturn(false);

    service.vote(principal, WORKOUT_ID, true);

    var ordered = org.mockito.Mockito.inOrder(indoorApprovalService, challengeWorkoutRepository);
    ordered.verify(indoorApprovalService).lockRacesForVote(principal.userId(), WORKOUT_ID);
    ordered.verify(challengeWorkoutRepository).findAllByWorkoutSessionIdForUpdate(WORKOUT_ID);
  }

  private void allowVoting() {
    when(indoorApprovalService.lockRacesForVote(principal.userId(), WORKOUT_ID)).thenReturn(true);
  }
}
