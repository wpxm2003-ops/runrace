package com.runrace.backend.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.activity.repository.UserDailyActiveRepository;
import com.runrace.backend.auth.repository.WithdrawnAuthUidRepository;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.IndoorRunApprovalRepository;
import com.runrace.backend.crew.service.CrewService;
import com.runrace.backend.feedback.repository.FeedbackRepository;
import com.runrace.backend.fitness.repository.DailyDistanceRepository;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.invite.repository.RaceInviteRepository;
import com.runrace.backend.nudge.repository.NudgeRepository;
import com.runrace.backend.push.repository.DeviceTokenRepository;
import com.runrace.backend.rival.repository.RivalRepository;
import com.runrace.backend.training.repository.NsmReportShareRepository;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class AccountWithdrawalTxTest {

  @Mock AppUserRepository appUserRepository;
  @Mock WorkoutSessionRepository workoutSessionRepository;
  @Mock RivalRepository rivalRepository;
  @Mock NudgeRepository nudgeRepository;
  @Mock DeviceTokenRepository deviceTokenRepository;
  @Mock IndoorRunApprovalRepository indoorRunApprovalRepository;
  @Mock ChallengeMemberRepository challengeMemberRepository;
  @Mock DailyDistanceRepository dailyDistanceRepository;
  @Mock UserDailyActiveRepository userDailyActiveRepository;
  @Mock RaceInviteRepository raceInviteRepository;
  @Mock CrewService crewService;
  @Mock FeedbackRepository feedbackRepository;
  @Mock ActivityHistoryService activityHistoryService;
  @Mock WithdrawnAuthUidRepository withdrawnAuthUidRepository;
  @Mock NsmReportShareRepository nsmReportShareRepository;

  @InjectMocks AccountWithdrawalTx tx;

  /**
   * 방문 기록은 레이스 정합성과 무관해 익명화 예외(운동 기록)에 들지 않는다 — 개인정보처리방침대로
   * 탈퇴 트랜잭션 안에서 지워야 한다.
   */
  @Test
  void deletesDailyActiveRecordsOnWithdrawal() {
    UUID userId = UUID.randomUUID();
    AppUser user = AppUser.builder()
        .id(userId)
        .firebaseUid("firebase-uid")
        .createdAt(OffsetDateTime.parse("2026-11-01T00:00:00Z"))
        .build();
    when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
    when(workoutSessionRepository.findAllByUserId(userId)).thenReturn(List.of());

    tx.anonymize(userId);

    verify(userDailyActiveRepository).deleteAllByUser(userId);
      verify(nsmReportShareRepository).eraseTrainingData(userId);
    // 대결 초대 기록(두 계정의 관계)도 지운다.
    verify(raceInviteRepository).deleteAllByUser(userId);
    // 같은 흐름의 기존 정리(일별 거리)도 그대로 돈다.
    verify(dailyDistanceRepository).deleteAllByUser(userId);
  }

  /** 피드백 작성자 표시 이름과 대기중 크루 가입 신청도 탈퇴 트랜잭션 안에서 정리한다. */
  @Test
  void clearsFeedbackDisplayNameAndCancelsPendingCrewApplications() {
    UUID userId = UUID.randomUUID();
    AppUser user = AppUser.builder()
        .id(userId)
        .firebaseUid("firebase-uid")
        .createdAt(OffsetDateTime.parse("2026-11-01T00:00:00Z"))
        .build();
    when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
    when(workoutSessionRepository.findAllByUserId(userId)).thenReturn(List.of());

    tx.anonymize(userId);

    verify(feedbackRepository).clearDisplayNameByUser(userId);
    verify(crewService).cancelPendingApplicationsForWithdrawal(userId);
  }

  /**
   * 원래 로그인 uid 차단 기록을 같은 트랜잭션에서 남긴다 — 커밋 뒤 Firebase 계정 삭제가 실패해도
   * 탈퇴 전에 받은 토큰으로 빈 계정이 다시 생기지 않는다. 시각은 익명화 시각과 같다.
   */
  @Test
  void recordsWithdrawnUidBlockInTheSameTransaction() {
    UUID userId = UUID.randomUUID();
    AppUser user = AppUser.builder()
        .id(userId)
        .firebaseUid("google-uid")
        .createdAt(OffsetDateTime.parse("2026-11-01T00:00:00Z"))
        .build();
    when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
    when(workoutSessionRepository.findAllByUserId(userId)).thenReturn(List.of());

    AccountWithdrawalTx.WithdrawalCleanup cleanup = tx.anonymize(userId);

    assertEquals("google-uid", cleanup.firebaseUid());
    verify(withdrawnAuthUidRepository).record("google-uid", user.getWithdrawnAt());
  }
}
