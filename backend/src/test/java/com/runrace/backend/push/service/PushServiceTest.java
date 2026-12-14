package com.runrace.backend.push.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingException;
import com.google.firebase.messaging.Message;
import com.google.firebase.messaging.MessagingErrorCode;
import com.runrace.backend.push.domain.DeviceToken;
import com.runrace.backend.push.domain.SystemPushHistory;
import com.runrace.backend.push.repository.DeviceTokenRepository;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.user.repository.AppUserRepositoryCustom.PushRecipient;
import java.time.OffsetDateTime;
import java.lang.reflect.Method;
import java.util.Map;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.MessageSource;

@ExtendWith(MockitoExtension.class)
class PushServiceTest {

  @Mock DeviceTokenRepository deviceTokenRepository;
  @Mock AppUserRepository appUserRepository;
  @Mock PushHistoryWriter pushHistoryWriter;
  @Mock PushSideEffectWriter pushSideEffectWriter;
  @Mock MessageSource messageSource;
  @Mock FirebaseMessaging firebaseMessaging;
  PushService service;

  @BeforeEach
  void setup() {
    service = new PushService(deviceTokenRepository, appUserRepository, pushHistoryWriter,
        pushSideEffectWriter, messageSource, new PushGateway());
  }

  private final UUID userId = UUID.randomUUID();

  private DeviceToken token(String platform, String fcmToken) {
    return DeviceToken.builder()
        .id(UUID.randomUUID())
        .platform(platform)
        .fcmToken(fcmToken)
        .updatedAt(OffsetDateTime.now())
        .build();
  }

  @SuppressWarnings("unchecked")
  private Map<String, String> dataOf(Message message) throws Exception {
    Method getData = Message.class.getDeclaredMethod("getData");
    getData.setAccessible(true);
    return (Map<String, String>) getData.invoke(message);
  }

  /** FirebaseApp.getApps()를 구성됨 상태로 스텁 — 대부분 테스트의 공통 전제. */
  private MockedStatic<FirebaseApp> appConfigured() {
    MockedStatic<FirebaseApp> app = mockStatic(FirebaseApp.class);
    app.when(FirebaseApp::getApps).thenReturn(List.of(mock(FirebaseApp.class)));
    return app;
  }

  // ── Firebase 미구성 ──────────────────────────────────────────────

  @Nested class FirebaseNotConfigured {
    @Test void sendLocalized_앱없으면_아무것도안함() {
      try (MockedStatic<FirebaseApp> app = mockStatic(FirebaseApp.class)) {
        app.when(FirebaseApp::getApps).thenReturn(List.of());

        service.sendLocalized(userId, "t", "b", null);

        verifyNoInteractions(appUserRepository, deviceTokenRepository, pushHistoryWriter, messageSource);
      }
    }

    @Test void sendToUserTokens_앱없으면_0반환() {
      try (MockedStatic<FirebaseApp> app = mockStatic(FirebaseApp.class)) {
        app.when(FirebaseApp::getApps).thenReturn(List.of());

        int sent = service.sendToUserTokens(userId, "제목", "본문", null, null);

        assertEquals(0, sent);
        verifyNoInteractions(deviceTokenRepository);
      }
    }
  }

  // ── sendLocalized: 가드 + 렌더링 + 이력저장 조건 ─────────────────────

  @Nested class SendLocalizedGuardAndRender {
    @Test void 알림꺼져있으면_전송안함() {
      try (MockedStatic<FirebaseApp> app = appConfigured()) {
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(false, "ko", null)));

        service.sendLocalized(userId, "t", "b", null);

        verifyNoInteractions(deviceTokenRepository);
      }
    }

    @Test void 사용자행없으면_기본허용() {
      try (MockedStatic<FirebaseApp> app = appConfigured()) {
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.empty());
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("제목");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("본문");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of());

        service.sendLocalized(userId, "t", "b", null);

        verify(deviceTokenRepository).findAllByUserId(userId);
      }
    }

    @Test void 단일인자_제목본문_플레이스홀더치환() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "ko", null)));
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("안녕 {0}");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("본문 {0}");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(token("android", "tok1")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-1");

        service.sendLocalized(userId, "t", "b", "철수", "/link", "some_type");

        ArgumentCaptor<SystemPushHistory> captor = ArgumentCaptor.forClass(SystemPushHistory.class);
        verify(pushHistoryWriter).write(captor.capture());
        assertEquals("안녕 철수", captor.getValue().getTitle());
        assertEquals("본문 철수", captor.getValue().getBody());
      }
    }

    @Test void 두인자버전_본문에_둘다치환_제목은_첫인자만() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "ko", null)));
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("{0}님 알림");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("{0} vs {1}");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(token("android", "tok1")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-1");

        service.sendLocalized(userId, "t", "b", "철수", "영희", "/link", "some_type");

        ArgumentCaptor<SystemPushHistory> captor = ArgumentCaptor.forClass(SystemPushHistory.class);
        verify(pushHistoryWriter).write(captor.capture());
        assertEquals("철수님 알림", captor.getValue().getTitle());
        assertEquals("철수 vs 영희", captor.getValue().getBody());
      }
    }

    @Test void 앞_인자에_든_자리표시자는_뒤_인자로_바꾸지_않는다() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "ko", null)));
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("{0}님 알림");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("{0}님 기록 {1}건 {2}");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(token("android", "tok1")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-1");

        service.sendLocalized(userId, "t", "b", "Runner{1}$1", "3", "/link", "some_type");

        ArgumentCaptor<SystemPushHistory> captor = ArgumentCaptor.forClass(SystemPushHistory.class);
        verify(pushHistoryWriter).write(captor.capture());
        assertEquals("Runner{1}$1님 알림", captor.getValue().getTitle());
        // 인자가 없는 {2}는 그대로 둔다(예전과 같다).
        assertEquals("Runner{1}$1님 기록 3건 {2}", captor.getValue().getBody());
      }
    }

    @Test void 거리_인자는_받는_사람_단위와_언어_표기로_렌더한다() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "en", "mi")));
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("{0}");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("{0} ran {1}.");
        when(messageSource.getMessage(eq("push.distance.mi"), any(), any(Locale.class))).thenReturn("{0} mi");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(token("android", "tok1")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-1");

        service.sendLocalized(userId, "t", "b", "Sam", PushDistance.tenths(5_000), "/link", "some_type");

        ArgumentCaptor<SystemPushHistory> captor = ArgumentCaptor.forClass(SystemPushHistory.class);
        verify(pushHistoryWriter).write(captor.capture());
        // 5,000m = 3.106...mi → 소수 1자리 반올림
        assertEquals("Sam ran 3.1 mi.", captor.getValue().getBody());
      }
    }

    @Test void 단위를_모르는_사람에게는_km로_보낸다() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "ko", null)));
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("{0}");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("{0}님이 {1} 달렸어요");
        when(messageSource.getMessage(eq("push.distance.km"), any(), any(Locale.class))).thenReturn("{0}km");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(token("android", "tok1")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-1");

        service.sendLocalized(userId, "t", "b", "민수", PushDistance.tenths(5_000), "/link", "some_type");

        ArgumentCaptor<SystemPushHistory> captor = ArgumentCaptor.forClass(SystemPushHistory.class);
        verify(pushHistoryWriter).write(captor.capture());
        assertEquals("민수님이 5.0km 달렸어요", captor.getValue().getBody());
      }
    }

    @Test void pushType없으면_이력저장안함() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "ko", null)));
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("제목");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("본문");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(token("android", "tok1")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-1");

        service.sendLocalized(userId, "t", "b", null); // pushType 없는 4-인자 오버로드

        verify(pushHistoryWriter, never()).write(any());
      }
    }

    @Test void 전송0건이면_pushType있어도_이력저장안함() {
      try (MockedStatic<FirebaseApp> app = appConfigured()) {
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "ko", null)));
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("제목");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("본문");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of()); // 토큰 없음

        service.sendLocalized(userId, "t", "b", null, "/link", "some_type");

        verify(pushHistoryWriter, never()).write(any());
      }
    }

    @Test void 이력저장실패는_발송호출자에게_전파하지않음() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "ko", null)));
        when(messageSource.getMessage(eq("t"), any(), any(Locale.class))).thenReturn("제목");
        when(messageSource.getMessage(eq("b"), any(), any(Locale.class))).thenReturn("본문");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(token("android", "tok1")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-1");
        doThrow(new RuntimeException("db down")).when(pushHistoryWriter).write(any());

        assertDoesNotThrow(() ->
            service.sendLocalized(userId, "t", "b", null, "/link", "race_workout"));

        verify(pushSideEffectWriter).recordError(
            eq("push_history"), eq("RuntimeException"), eq("db down"), any(),
            eq("userId=" + userId + " pushType=race_workout"));
      }
    }

    @Test void 라이벌푸시에는_uuid를제외한_분석타입을싣는다() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(appUserRepository.findPushRecipient(userId)).thenReturn(Optional.of(new PushRecipient(true, "ko", null)));
        when(messageSource.getMessage(eq("rival.workout.title"), any(), any(Locale.class))).thenReturn("제목");
        when(messageSource.getMessage(eq("rival.workout.0"), any(), any(Locale.class))).thenReturn("본문");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(token("android", "tok1")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-1");

        service.sendLocalized(userId, "rival.workout.title", "rival.workout.0",
            "철수", "3.0", "/rivals", "rival_workout:" + UUID.randomUUID());

        ArgumentCaptor<Message> message = ArgumentCaptor.forClass(Message.class);
        verify(firebaseMessaging).send(message.capture());
        assertEquals("rival_workout", dataOf(message.getValue()).get("type"));
      }
    }
  }

  // ── sendToUserTokens: FCM 전송/에러 처리 ─────────────────────────

  @Nested class SendToUserTokens {
    @Test void 여러토큰_모두성공하면_전송건수합산() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        when(deviceTokenRepository.findAllByUserId(userId))
            .thenReturn(List.of(token("android", "tok1"), token("web", "tok2")));
        when(firebaseMessaging.send(any(Message.class))).thenReturn("msg-id");

        int sent = service.sendToUserTokens(userId, "제목", "본문", "/link", null);

        assertEquals(2, sent);
        verify(firebaseMessaging, org.mockito.Mockito.times(2)).send(any(Message.class));
      }
    }

    @Test void 죽은토큰이면_삭제하고_에러로그는_안남김() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        DeviceToken deadToken = token("android", "dead-tok");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(deadToken));
        FirebaseMessagingException ex = mock(FirebaseMessagingException.class);
        when(ex.getMessagingErrorCode()).thenReturn(MessagingErrorCode.UNREGISTERED);
        when(firebaseMessaging.send(any(Message.class))).thenThrow(ex);

        int sent = service.sendToUserTokens(userId, "제목", "본문", null, null);

        assertEquals(0, sent);
        verify(pushSideEffectWriter).deleteDeadToken(deadToken.getId());
        verify(pushSideEffectWriter, never()).recordError(any(), any(), any(), any(), any());
      }
    }

    @Test void 유효하지않은토큰도_삭제대상() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        DeviceToken badToken = token("ios", "bad-tok");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(badToken));
        FirebaseMessagingException ex = mock(FirebaseMessagingException.class);
        when(ex.getMessagingErrorCode()).thenReturn(MessagingErrorCode.INVALID_ARGUMENT);
        when(firebaseMessaging.send(any(Message.class))).thenThrow(ex);

        service.sendToUserTokens(userId, "제목", "본문", null, null);

        verify(pushSideEffectWriter).deleteDeadToken(badToken.getId());
      }
    }

    @Test void 죽지않은토큰실패면_삭제안하고_에러로그남김() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        DeviceToken t = token("android", "tok1");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(t));
        FirebaseMessagingException ex = mock(FirebaseMessagingException.class);
        when(ex.getMessagingErrorCode()).thenReturn(MessagingErrorCode.INTERNAL);
        when(ex.getMessage()).thenReturn("internal error");
        when(firebaseMessaging.send(any(Message.class))).thenThrow(ex);

        int sent = service.sendToUserTokens(userId, "제목", "본문", null, null);

        assertEquals(0, sent);
        verify(pushSideEffectWriter, never()).deleteDeadToken(any());
        verify(pushSideEffectWriter).recordError(
            eq("push"), eq("INTERNAL"), eq("internal error"), eq(null), eq("userId=" + userId + " platform=android"));
      }
    }

    @Test void FCM이외_예외나도_한토큰만_실패하고_계속진행() throws Exception {
      try (MockedStatic<FirebaseApp> app = appConfigured();
           MockedStatic<FirebaseMessaging> fm = mockStatic(FirebaseMessaging.class)) {
        fm.when(FirebaseMessaging::getInstance).thenReturn(firebaseMessaging);
        DeviceToken bad = token("android", "bad");
        DeviceToken good = token("android", "good");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of(bad, good));
        when(firebaseMessaging.send(any(Message.class)))
            .thenThrow(new RuntimeException("network"))
            .thenReturn("msg-id");

        int sent = service.sendToUserTokens(userId, "제목", "본문", null, null);

        assertEquals(1, sent);
        verify(pushSideEffectWriter).recordError(
            eq("push"), eq("RuntimeException"), eq("network"), any(),
            eq("userId=" + userId + " platform=android"));
      }
    }

    /** 수신 선호 게이트는 send가 맡는다 — 토큰 발송 단계는 사용자 행을 다시 읽지 않는다. */
    @Test void 토큰발송단계는_사용자조회안함() {
      try (MockedStatic<FirebaseApp> app = appConfigured()) {
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of());

        service.sendToUserTokens(userId, "제목", "본문", null, null);

        verifyNoInteractions(appUserRepository);
      }
    }
  }

  // ── 수신자별 조회 횟수 ──────────────────────────────────────────

  @Nested class RecipientLookup {
    /** 예전에는 수신 선호 2번 + 언어 1번(수신자당 3쿼리)이었다 — 지금은 한 번에 읽는다. */
    @Test void 수신선호와언어를_한번에_읽는다() {
      try (MockedStatic<FirebaseApp> app = appConfigured()) {
        when(appUserRepository.findPushRecipient(userId))
            .thenReturn(Optional.of(new PushRecipient(true, "en", null)));
        when(messageSource.getMessage(eq("t"), any(), eq(Locale.forLanguageTag("en")))).thenReturn("title");
        when(messageSource.getMessage(eq("b"), any(), eq(Locale.forLanguageTag("en")))).thenReturn("body");
        when(deviceTokenRepository.findAllByUserId(userId)).thenReturn(List.of());

        service.sendLocalized(userId, "t", "b", null);

        verify(appUserRepository, org.mockito.Mockito.times(1)).findPushRecipient(userId);
        org.mockito.Mockito.verifyNoMoreInteractions(appUserRepository);
      }
    }
  }
}
