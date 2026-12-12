package com.runrace.backend.notification;

import com.runrace.backend.activity.domain.UserTimeZones;
import com.runrace.backend.event.WorkoutEvents;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.push.repository.SystemPushHistoryRepository;
import com.runrace.backend.push.service.PushDistance;
import com.runrace.backend.push.service.PushService;
import com.runrace.backend.rival.repository.RivalRepository;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/** 운동 도메인 이벤트 리스너 (푸시 알림 + 리소스 정리). */
@Component
@RequiredArgsConstructor
public class WorkoutNotifications {

  private static final int RIVAL_VARIANTS = 5;
  private static final int DAILY_RACE_NOTIFICATION_LIMIT = 3;
  private static final String RACE_WORKOUT_PUSH_TYPE = "race_workout";

  private final PushService pushService;
  private final ImageUploadService imageUploadService;
  private final RivalRepository rivalRepository;
  private final ChallengeMemberRepository challengeMemberRepository;
  private final SystemPushHistoryRepository systemPushHistoryRepository;
  private final AppUserRepository appUserRepository;

  @AsyncPushListener
  public void onIndoorRunPendingApproval(WorkoutEvents.IndoorRunPendingApprovalEvent event) {
    String name = event.submitterNickname() != null ? event.submitterNickname() : "";
    String link = NotificationLinks.challengeLink(event.challengeId());
    for (UUID voterId : event.voterUserIds()) {
      pushService.sendLocalized(
          voterId, "workout.approval_request.title", "workout.approval_request.body", name, link);
    }
  }

  /**
   * 가져온 기록 승인 요청 — 가져오기 요청 한 번에 레이스당 한 통. 한 건이면 예전과 같은 문구,
   * 여러 건이면 건수를 담은 문구로 보낸다(30일 백필이 항목마다 푸시를 쏟지 않게).
   */
  @AsyncPushListener
  public void onImportApprovalsRequested(WorkoutEvents.ImportApprovalsRequestedEvent event) {
    String name = event.submitterNickname() != null ? event.submitterNickname() : "";
    String link = NotificationLinks.challengeLink(event.challengeId());
    String titleKey = "workout.import_approval_request.title";
    for (UUID voterId : event.voterUserIds()) {
      if (event.count() == 1) {
        pushService.sendLocalized(voterId, titleKey, "workout.import_approval_request.body", name, link);
      } else {
        pushService.sendLocalized(voterId, titleKey, "workout.import_approval_request_multi.body",
            name, String.valueOf(event.count()), link, null);
      }
    }
  }

  @AsyncPushListener
  public void onIndoorRunApproved(WorkoutEvents.IndoorRunApprovedEvent event) {
    pushService.sendLocalized(
        event.submitterUserId(), "workout.approved.title", "workout.approved.body", null);
  }

  /**
   * 라이벌이 운동을 완료하면 해당 사람을 라이벌로 등록한 유저들에게 도발 푸시를 보낸다.
   * 같은 라이벌의 알림은 하루 1회로 제한한다. "하루"는 받는 사람의 시간대(users.time_zone) 기준
   * 자정부터다 — 서버 JVM 시간대로 자르면 해외 사용자는 현지 낮에 한도가 초기화된다.
   */
  @AsyncPushListener
  public void onWorkoutSaved(WorkoutEvents.WorkoutSavedEvent event) {
    var toNotify = rivalRepository.findUserIdsWhoHaveMeAsRival(event.userId());
    PushDistance distance = PushDistance.tenths(event.distanceM());
    OffsetDateTime now = OffsetDateTime.now();

    // 여러 레이스를 함께 뛰더라도 같은 운동으로 수신자에게 푸시는 한 번만 보낸다.
    Map<UUID, Long> sharedRaceByUser = new LinkedHashMap<>();
    var sharedRaceParticipants = event.gpsRaceIds() == null
        ? challengeMemberRepository.findSharedActiveRaceParticipants(event.userId(), now)
        : challengeMemberRepository.findSharedActiveRaceParticipants(event.userId(), now, event.gpsRaceIds());
    sharedRaceParticipants.forEach(row -> sharedRaceByUser.putIfAbsent(row.userId(), row.challengeId()));

    Set<UUID> recipients = new HashSet<>(sharedRaceByUser.keySet());
    recipients.addAll(toNotify);
    Map<UUID, OffsetDateTime> todayStartByUser = todayStartByUser(recipients, now);

    for (var entry : sharedRaceByUser.entrySet()) {
      OffsetDateTime todayStart = todayStartByUser.get(entry.getKey());
      long sentToday = systemPushHistoryRepository.countByUserIdAndPushTypeAndSentAtAfter(
          entry.getKey(), RACE_WORKOUT_PUSH_TYPE, todayStart);
      if (sentToday >= DAILY_RACE_NOTIFICATION_LIMIT) continue;

      String bodyKey = sentToday == DAILY_RACE_NOTIFICATION_LIMIT - 1
          ? "race.workout.last"
          : "race.workout.body";
      pushService.sendLocalized(entry.getKey(), "race.workout.title", bodyKey,
          event.nickname(), distance,
          NotificationLinks.challengeLink(entry.getValue()), RACE_WORKOUT_PUSH_TYPE);
    }

    if (toNotify.isEmpty()) return;
    String pushType = "rival_workout:" + event.userId();
    String bodyKey = NotificationVariants.randomKey("rival.workout.", RIVAL_VARIANTS);

    for (var userId : toNotify) {
      // 같은 진행 중 레이스 참가자는 레이스 알림 대상이므로 라이벌 알림을 중복 발송하지 않는다.
      // 일일 3회 한도에 도달한 뒤에도 라이벌 알림으로 우회하지 않는다.
      if (sharedRaceByUser.containsKey(userId)) continue;
      if (systemPushHistoryRepository.existsByUserIdAndPushTypeAndSentAtAfter(
          userId, pushType, todayStartByUser.get(userId))) {
        continue;
      }
      pushService.sendLocalized(userId, "rival.workout.title", bodyKey,
          event.nickname(), distance, "/rivals", pushType);
    }
  }

  /** 수신자별 현지 오늘 0시. 시간대가 없거나 잘못됐으면 Asia/Seoul({@link UserTimeZones#resolve}). */
  private Map<UUID, OffsetDateTime> todayStartByUser(Set<UUID> userIds, OffsetDateTime now) {
    Map<UUID, ZoneId> zones = new HashMap<>();
    if (!userIds.isEmpty()) {
      for (var row : appUserRepository.findTimeZonesByIds(userIds)) {
        zones.put(row.getUserId(), UserTimeZones.resolve(row.getTimeZone()));
      }
    }
    Map<UUID, OffsetDateTime> result = new HashMap<>();
    for (UUID userId : userIds) {
      ZoneId zone = zones.getOrDefault(userId, UserTimeZones.resolve(null));
      result.put(userId, now.atZoneSameInstant(zone).toLocalDate().atStartOfDay(zone).toOffsetDateTime());
    }
    return result;
  }

  /**
   * 활성 신발이 교체 목표 거리에 도달하면 소유자에게 교체 권장 푸시를 보낸다.
   * 같은 신발에 대해서는 1회만 발송한다.
   */
  @AsyncPushListener
  public void onShoeReplacementDue(WorkoutEvents.ShoeReplacementDueEvent event) {
    String pushType = "shoe_replace:" + event.shoeId();
    if (systemPushHistoryRepository.existsByUserIdAndPushType(event.userId(), pushType)) return;
    pushService.sendLocalized(event.userId(), "shoe.replace.title", "shoe.replace.body",
        event.shoeName(), PushDistance.whole(event.totalM()), "/shoes", pushType);
  }

  /**
   * 운동 삭제 후 S3 이미지 정리.
   * DB 커밋 이후 처리하여 트랜잭션 내 네트워크 I/O를 방지한다.
   */
  @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
  public void onWorkoutImageDeleted(WorkoutEvents.WorkoutImageDeletedEvent event) {
    // delete가 내부에서 실패를 로깅·삼키므로 호출부 try/catch 불필요.
    imageUploadService.delete(event.imageUrl());
  }
}
