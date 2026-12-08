package com.runrace.backend.notification;

import com.runrace.backend.config.PushAsyncConfig;
import com.runrace.backend.event.ChallengeEvents;
import com.runrace.backend.event.ChallengeEvents.ChallengeEndedEvent;
import com.runrace.backend.event.ChallengeEvents.ChallengeEndedNoParticipantsEvent;
import com.runrace.backend.event.ChallengeEvents.MilestoneReachedEvent;
import com.runrace.backend.event.ChallengeEvents.RankOvertakeEvent;
import com.runrace.backend.push.service.PushService;
import com.runrace.backend.upload.ImageUploadService;
import lombok.RequiredArgsConstructor;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 레이스 도메인의 푸시 알림을 처리한다.
 *
 * <p>트랜잭션 커밋 이후에만 동작하므로, 롤백된 레이스에 대해 알림이 나가지 않는다.
 * 외부 푸시(FCM)를 DB 트랜잭션으로 감싸지 않도록 리스너 자체에는 트랜잭션을 두지 않는다
 * (필요한 읽기는 각 리포지토리 호출이 자체 트랜잭션으로 처리).
 *
 * <p>푸시 리스너는 전용 실행기에서 비동기로 돈다({@link PushAsyncConfig}) — 요청 응답이 FCM을 기다리지
 * 않는다. 포화 시 버려질 수 있는 best-effort라서다. 경품 이미지 S3 정리는 유실되면 고아 객체가 남으므로
 * 커밋 직후 요청 스레드에서 동기로 둔다(CrewNotifications·WorkoutNotifications도 같은 기준).
 */
@Component
@RequiredArgsConstructor
public class ChallengeNotifications {
  private final PushService pushService;
  private final ImageUploadService imageUploadService;

  /** 풀별 변형 개수(messages*.properties의 challenge.milestone50.0~9 등과 일치). */
  private static final int VARIANTS = 10;

  @Async(PushAsyncConfig.PUSH_EXECUTOR)
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void onMilestoneReached(MilestoneReachedEvent event) {
    // 변형은 이벤트당 한 번만 골라(=모두 같은 문구) 각 수신자의 언어로 렌더링한다.
    String bodyKey = NotificationVariants.randomKey("challenge.milestone50.", VARIANTS);
    String link = NotificationLinks.challengeLink(event.challengeId());
    event.otherMemberIds().forEach(userId ->
        pushService.sendLocalized(
            userId, "challenge.milestone.title", bodyKey, event.achieverNickname(), link));
  }

  @Async(PushAsyncConfig.PUSH_EXECUTOR)
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void onChallengeEndedNoParticipants(ChallengeEndedNoParticipantsEvent event) {
    pushService.sendLocalized(
        event.creatorUserId(),
        "challenge.ended_no_member.title",
        "challenge.ended_no_member.body",
        null,
        NotificationLinks.challengeLink(event.challengeId()));
  }

  @Async(PushAsyncConfig.PUSH_EXECUTOR)
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void onChallengeEnded(ChallengeEndedEvent event) {
    String bodyKey =
        event.winnerNickname() != null ? "challenge.ended.body" : "challenge.ended.body_no_winner";
    String link = NotificationLinks.challengeLink(event.challengeId());
    event.memberIds().forEach(userId ->
        pushService.sendLocalized(
            userId, "challenge.ended.title", bodyKey, event.winnerNickname(), link));
  }

  /** 레이스 삭제 시 고아가 된 경품 S3 이미지 정리. (deletePrivate가 내부에서 실패를 로깅·삼킴) */
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void onPrizeImagesOrphaned(ChallengeEvents.PrizeImagesOrphanedEvent event) {
    imageUploadService.deleteAllPrivate(event.imageKeys());
  }

  @Async(PushAsyncConfig.PUSH_EXECUTOR)
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void onRankOvertake(RankOvertakeEvent event) {
    String bodyKey = NotificationVariants.randomKey("challenge.overtake.", VARIANTS);
    String link = NotificationLinks.challengeLink(event.challengeId());
    event.overtakenUserIds().forEach(userId ->
        pushService.sendLocalized(
            userId, "challenge.overtake.title", bodyKey, event.overtakerNickname(), link));
  }
}
