package com.runrace.backend.auth.service;

import com.runrace.backend.activity.repository.UserDailyActiveRepository;
import com.runrace.backend.auth.repository.WithdrawnAuthUidRepository;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.IndoorRunApprovalRepository;
import com.runrace.backend.crew.service.CrewService;
import com.runrace.backend.feedback.repository.FeedbackRepository;
import com.runrace.backend.fitness.repository.DailyDistanceRepository;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.domain.ActivityTargetType;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.invite.repository.RaceInviteRepository;
import com.runrace.backend.nudge.repository.NudgeRepository;
import com.runrace.backend.push.repository.DeviceTokenRepository;
import com.runrace.backend.rival.repository.RivalRepository;
import com.runrace.backend.training.repository.NsmReportShareRepository;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * 탈퇴(익명화)의 DB 작업을 하나의 트랜잭션으로 원자적으로 수행한다.
 * 외부 I/O(S3 이미지 삭제·Firebase 계정 삭제)는 트랜잭션 밖에서 호출 측이 처리하도록,
 * 정리에 필요한 값(원래 firebaseUid·삭제할 이미지 URL)만 모아 반환한다.
 */
@Component
@RequiredArgsConstructor
class AccountWithdrawalTx {

  private final AppUserRepository appUserRepository;
  private final WorkoutSessionRepository workoutSessionRepository;
  private final RivalRepository rivalRepository;
  private final NudgeRepository nudgeRepository;
  private final DeviceTokenRepository deviceTokenRepository;
  private final IndoorRunApprovalRepository indoorRunApprovalRepository;
  private final ChallengeMemberRepository challengeMemberRepository;
  private final DailyDistanceRepository dailyDistanceRepository;
  private final UserDailyActiveRepository userDailyActiveRepository;
  private final RaceInviteRepository raceInviteRepository;
  private final CrewService crewService;
  private final FeedbackRepository feedbackRepository;
  private final ActivityHistoryService activityHistoryService;
  private final WithdrawnAuthUidRepository withdrawnAuthUidRepository;
  private final NsmReportShareRepository nsmReportShareRepository;

  /** 정리 작업에 필요한 부수 정보(트랜잭션 밖에서 사용). */
  record WithdrawalCleanup(String firebaseUid, List<String> imageUrls) {}

  @Transactional
  public WithdrawalCleanup anonymize(UUID userId) {
    // 모든 계정 변경과 같은 행 잠금을 사용한다. 탈퇴가 시작된 뒤 오래된 설정/프로필
    // 엔티티가 개인정보와 firebaseUid를 다시 저장하는 경쟁을 막는다.
    AppUser user = appUserRepository.getRequiredActiveForUpdate(userId);
    String originalFirebaseUid = user.getFirebaseUid();

    // 1. 운동 기록: 행·집계는 보존, GPS 경로·이미지(개인 위치정보)만 제거. 이미지는 S3 정리용 URL 수집.
    List<WorkoutSession> sessions = workoutSessionRepository.findAllByUserId(userId);
    List<String> imageUrls = sessions.stream()
        .map(WorkoutSession::getImageUrl)
        .filter(Objects::nonNull)
        .toList();
    sessions.forEach(WorkoutSession::scrubPersonalData);
    workoutSessionRepository.saveAll(sessions);

    // 2. 개인·대인 데이터 삭제(레이스 정합성과 무관).
    rivalRepository.deleteAllByUser(userId);
    nudgeRepository.deleteAllByUser(userId);
    deviceTokenRepository.deleteAllByUser(userId);
    indoorRunApprovalRepository.deleteAllByVoter(userId);
    dailyDistanceRepository.deleteAllByUser(userId);
    nsmReportShareRepository.eraseTrainingData(userId);
    // 재방문 측정용 일일 활성 기록 — 레이스 정합성과 무관한 방문 이력이라 익명화로 남기지 않고
    // 지운다(개인정보처리방침: 탈퇴 시 지체 없이 파기, 예외는 레이스용 익명 운동 기록뿐).
    // 그래서 과거 날짜의 방문 기준 DAU는 탈퇴가 생기면 소급해서 조금 줄 수 있다.
    userDailyActiveRepository.deleteAllByUser(userId);
    // 대결 초대 기록 — 두 계정의 관계 정보라 초대자·초대받은 사람 어느 쪽이 탈퇴해도 지운다.
    // 가입 경로 집계(users.signup_*, source=invite)는 개인을 식별할 수 없어 그대로 남는다.
    raceInviteRepository.deleteAllByUser(userId);
    // 라이브(잠정) 진행률 — 러닝 중 탈퇴하면 익명화된 계정이 신선도 윈도(15분) 동안
    // "지금 뛰는 중"으로 리더보드에 남고 진행바까지 부풀어 있다. challenge_member 행 자체는
    // 레이스 정합성을 위해 보존하되 이 두 컬럼만 비운다.
    challengeMemberRepository.clearLiveProgressForUser(userId);
    // 크루 멤버십 정리 — 리더면 승계, 혼자면 크루 삭제 (REQUIRED 전파로 같은 트랜잭션에 합류).
    crewService.removeMembershipForWithdrawal(userId);
    // 대기중 크루 가입 신청 — 리더 인박스에 남거나 승인돼 익명 계정이 합류하지 않게 취소한다.
    crewService.cancelPendingApplicationsForWithdrawal(userId);
    // 피드백 본문은 남기되 작성자 표시 이름(개인정보)은 지운다.
    feedbackRepository.clearDisplayNameByUser(userId);
    activityHistoryService.scrubWorkoutImportApp(userId);
    activityHistoryService.recordSelf(
        userId, ActivityAction.ACCOUNT_WITHDRAWN, ActivityTargetType.USER, userId);

    // 3. 계정 익명화 — 개인정보 제거, firebase_uid는 tombstone(재로그인 불가). challenge_member 등은 보존.
    OffsetDateTime withdrawnAt = OffsetDateTime.now();
    user.withdraw(withdrawnAt);
    appUserRepository.save(user);
    // 4. 원래 로그인 uid 차단 기록 — 같은 트랜잭션이라 익명화와 함께 커밋된다. 커밋 뒤 Firebase 계정
    // 삭제가 늦거나 실패해도, 탈퇴 전에 받은 토큰이 빈 계정을 다시 만들지 못한다(UserProvisioningService).
    withdrawnAuthUidRepository.record(originalFirebaseUid, withdrawnAt);

    return new WithdrawalCleanup(originalFirebaseUid, imageUrls);
  }
}
