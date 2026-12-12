package com.runrace.backend.challenge.repository;

import com.runrace.backend.challenge.domain.ApprovalStatus;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ChallengeWorkoutRepository
    extends JpaRepository<ChallengeWorkout, Long>, ChallengeWorkoutRepositoryCustom {

  boolean existsByChallengeIdAndWorkoutSessionId(Long challengeId, Long workoutSessionId);
  boolean existsByWorkoutSessionIdAndApprovalStatus(Long workoutId, ApprovalStatus status);

  @Query("select w.challenge.id from ChallengeWorkout w where w.workoutSession.id = :workoutId")
  List<Long> findRaceIdsForWorkout(@Param("workoutId") Long workoutId);

  @Query("select distinct w.challenge.id from ChallengeWorkout w where w.user.id = :userId "
      + "and w.workoutSession.id in :workoutIds")
  List<Long> findRaceIdsForOwnedWorkouts(
      @Param("userId") UUID userId, @Param("workoutIds") List<Long> workoutIds);

  @Query("select w.challenge.id from ChallengeWorkout w where w.workoutSession.id = :workoutId "
      + "and exists (select v.id from IndoorRunApproval v where v.challengeWorkout.workoutSession.id = :workoutId "
      + "and v.voter.id = :voterId)")
  List<Long> findVoterRaceIdsForWorkout(
      @Param("voterId") UUID voterId, @Param("workoutId") Long workoutId);
}
