package com.runrace.backend.notification;

import com.runrace.backend.event.NudgeEvents;
import com.runrace.backend.push.service.PushService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/** 콕 찌르기 푸시를 커밋 후 처리한다. */
@Component
@RequiredArgsConstructor
public class NudgeNotifications {
  private final PushService pushService;

  @AsyncPushListener
  public void onNudgeSent(NudgeEvents.NudgeSent event) {
    pushService.sendLocalized(
        event.receiverUserId(), event.titleKey(), event.bodyKey(), event.senderNickname());
  }
}
