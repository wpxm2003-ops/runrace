package com.runrace.backend.push.service;

import com.google.firebase.messaging.AndroidConfig;
import com.google.firebase.messaging.ApnsConfig;
import com.google.firebase.messaging.Aps;
import com.google.firebase.messaging.FirebaseMessagingException;
import com.google.firebase.messaging.Message;
import com.google.firebase.messaging.MessagingErrorCode;
import com.google.firebase.messaging.Notification;
import com.google.firebase.messaging.WebpushConfig;
import com.google.firebase.messaging.WebpushNotification;
import com.runrace.backend.common.DistanceUnit;
import com.runrace.backend.common.SupportedLanguages;
import com.runrace.backend.observability.service.ErrorLogService;
import com.runrace.backend.push.domain.DeviceToken;
import com.runrace.backend.push.domain.SystemPushHistory;
import com.runrace.backend.push.repository.DeviceTokenRepository;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.user.repository.AppUserRepositoryCustom.PushRecipient;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.MessageSource;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class PushService {
  private static final Logger log = LoggerFactory.getLogger(PushService.class);
  private static final String TITLE_SUFFIX = ".title";

  private final DeviceTokenRepository deviceTokenRepository;
  private final AppUserRepository appUserRepository;
  private final PushHistoryWriter pushHistoryWriter;
  private final PushSideEffectWriter pushSideEffectWriter;
  private final MessageSource messageSource;
  private final PushGateway gateway;

  public static final String RUN_PLAN_TYPE = "personal_run_plan";

  /**
   * 수신자 언어로 title/body 키를 렌더링해 전송한다. {0} 자리표시자는 직접 치환하므로
   * (MessageFormat 미사용) 영어·스페인어의 애포스트로피를 이스케이프하지 않아도 된다.
   *
   * @param arg {0}에 치환할 값(닉네임 등). 없으면 null.
   */
  public void sendLocalized(UUID userId, String titleKey, String bodyKey, String arg) {
    send(userId, titleKey, bodyKey, null, null, arg);
  }

  /**
   * @param link 알림 탭 시 이동할 앱 내 경로(예: "/challenges/123"). 없으면 null.
   */
  public void sendLocalized(UUID userId, String titleKey, String bodyKey, String arg, String link) {
    send(userId, titleKey, bodyKey, link, null, arg);
  }

  /**
   * @param pushType 발송 유형 식별자(예: "streak_risk"). null이면 이력 미저장.
   */
  public void sendLocalized(UUID userId, String titleKey, String bodyKey, String arg, String link, String pushType) {
    send(userId, titleKey, bodyKey, link, pushType, arg);
  }

  /**
   * {0}=arg0, {1}=arg1 두 인자 치환 — 라이벌 알림 등 복수 인자 메시지용.
   * arg1이 {@link PushDistance}면 받는 사람의 거리 단위·언어로 숫자와 단위를 함께 렌더한다.
   */
  public void sendLocalized(UUID userId, String titleKey, String bodyKey,
      String arg0, Object arg1, String link, String pushType) {
    send(userId, titleKey, bodyKey, link, pushType, arg0, arg1);
  }

  /**
   * 발송 코어 — 가드·로케일·렌더·전송·이력 저장을 한 곳에 모은다.
   * title은 첫 인자({0})만, body는 모든 인자({0},{1},…)를 치환한다.
   */
  private void send(UUID userId, String titleKey, String bodyKey, String link, String pushType, Object... args) {
    if (!gateway.available()) return;
    // 수신 선호와 언어를 한 번에 읽는다(예전에는 수신 선호 2번 + 언어 1번, 수신자당 3쿼리).
    PushRecipient recipient =
        appUserRepository.findPushRecipient(userId).orElse(PushRecipient.UNKNOWN);
    // 알림을 끈 사용자에게는 모든 푸시(이벤트·리텐션)를 보내지 않는다.
    if (!recipient.pushEnabled()) return;
    Locale locale = Locale.forLanguageTag(SupportedLanguages.normalizeOrDefault(recipient.langCd()));
    DistanceUnit unit = DistanceUnit.orDefault(recipient.distanceUnit());
    String[] texts = new String[args.length];
    for (int i = 0; i < args.length; i++) texts[i] = argText(args[i], locale, unit);
    String title = render(titleKey, locale, texts.length > 0 ? texts[0] : null);
    String body = render(bodyKey, locale, texts);
    boolean scheduledRun = RUN_PLAN_TYPE.equals(pushType);
    int sent = sendToUserTokens(userId, title, body, link, analyticsType(pushType, titleKey));
    // 토큰이 없어 실제로 한 건도 접수되지 않았으면 이력을 남기지 않는다.
    if (pushType != null && sent > 0 && !scheduledRun) {
      try {
        pushHistoryWriter.write(SystemPushHistory.of(userId, pushType, title, body));
      } catch (Exception e) {
        // 푸시는 이미 접수됐다. 이력 실패 때문에 원 요청을 실패로 보이게 하지 않는다.
        log.error("푸시 이력 저장 실패 (userId={}, pushType={})", userId, pushType, e);
        recordErrorBestEffort(
            "push_history", e.getClass().getSimpleName(), e.getMessage(),
            ErrorLogService.stackTraceOf(e), "userId=" + userId + " pushType=" + pushType);
      }
    }
  }

  private static String analyticsType(String pushType, String titleKey) {
    if (pushType != null && !pushType.isBlank()) {
      int separator = pushType.indexOf(':');
      return separator >= 0 ? pushType.substring(0, separator) : pushType;
    }
    return titleKey.endsWith(TITLE_SUFFIX)
        ? titleKey.substring(0, titleKey.length() - TITLE_SUFFIX.length())
        : titleKey;
  }

  /** 자리표시자 값 — 거리는 받는 사람 단위로 "5.2 km"/"3.2 mi"처럼(표기는 언어별 push.distance.*), 그 밖은 그대로. */
  private String argText(Object arg, Locale locale, DistanceUnit unit) {
    if (arg instanceof PushDistance distance) {
      return render("push.distance." + unit.code(), locale, distance.number(unit));
    }
    return arg != null ? arg.toString() : null;
  }

  /**
   * {i} 자리표시자를 args[i](non-null)로 치환. MessageFormat 미사용(애포스트로피 이스케이프 불필요).
   * 문구에서 한 번에 치환한다 — 앞 인자(닉네임 등 사용자 입력)에 든 "{1}"이 뒤 인자로 바뀌지 않게.
   */
  private String render(String key, Locale locale, String... args) {
    String msg = messageSource.getMessage(key, null, locale);
    Matcher m = PLACEHOLDER.matcher(msg);
    StringBuilder out = new StringBuilder();
    while (m.find()) {
      int i = Integer.parseInt(m.group(1));
      String value = i < args.length && args[i] != null ? args[i] : m.group();
      m.appendReplacement(out, Matcher.quoteReplacement(value));
    }
    m.appendTail(out);
    return out.toString();
  }

  private static final Pattern PLACEHOLDER = Pattern.compile("\\{(\\d{1,2})\\}");

  /**
   * 이 사용자의 모든 기기 토큰으로 보낸다. 수신 선호 게이트는 호출 측({@link #send})이 이미 통과시켰다.
   *
   * @return FCM 접수에 성공한 토큰 수(실제 전송된 건수). 0이면 전송 대상 없음.
   */
  int sendToUserTokens(UUID userId, String title, String body, String link, String type) {
    if (!gateway.available()) return 0;
    boolean scheduledRun = RUN_PLAN_TYPE.equals(type);
    List<DeviceToken> tokens = scheduledRun ? deviceTokenRepository.lockForScheduledSend(userId)
        : deviceTokenRepository.findAllByUserId(userId);
    int sent = 0;
    for (DeviceToken t : tokens) {
      Message msg = buildMessage(t, title, body, link, type);
      try {
        gateway.send(msg);
        sent++;
      } catch (FirebaseMessagingException e) {
        // 더 이상 유효하지 않은 토큰은 제거해 누적·재시도를 막는다. 그 외는 best-effort.
        String code = e.getMessagingErrorCode() != null ? e.getMessagingErrorCode().name() : "UNKNOWN";
        String ctx = "userId=" + userId + " platform=" + t.getPlatform();
        if (isDeadToken(e.getMessagingErrorCode())) {
          if (scheduledRun) deviceTokenRepository.delete(t);
          else deleteDeadTokenBestEffort(t);
        } else {
          log.warn("FCM 전송 실패 (userId={}, platform={}, code={})", userId, t.getPlatform(), code);
          recordErrorBestEffort("push", code, e.getMessage(), null, ctx);
        }
      } catch (Exception e) {
        log.warn("FCM 전송 중 예외 (userId={}, platform={})", userId, t.getPlatform(), e);
        recordErrorBestEffort("push", e.getClass().getSimpleName(), e.getMessage(),
            ErrorLogService.stackTraceOf(e), "userId=" + userId + " platform=" + t.getPlatform());
      }
    }
    return sent;
  }

  private void deleteDeadTokenBestEffort(DeviceToken token) {
    try {
      pushSideEffectWriter.deleteDeadToken(token.getId());
    } catch (Exception e) {
      // 푸시 발송은 이미 실패했다. 정리 실패까지 호출자에게 전파해 이벤트 흐름을 깨지 않는다.
      log.warn("무효 FCM 토큰 삭제 실패 (tokenId={}): {}", token.getId(), e.getMessage());
    }
  }

  private void recordErrorBestEffort(
      String source, String errorCode, String message, String stack, String context) {
    try {
      pushSideEffectWriter.recordError(source, errorCode, message, stack, context);
    } catch (Exception e) {
      // 관측 데이터 저장 실패가 원래 푸시·도메인 이벤트의 성공 여부를 바꾸면 안 된다.
      log.warn("푸시 오류 로그 저장 실패 (source={}, code={}): {}", source, errorCode, e.getMessage());
    }
  }

  private static Message buildMessage(
      DeviceToken token, String title, String body, String link, String type) {
    Message.Builder builder =
        Message.builder()
            .setToken(token.getFcmToken())
            .setNotification(Notification.builder().setTitle(title).setBody(body).build());

    // 알림 탭 시 이동할 앱 내 경로 — 네이티브/웹 공통 data 페이로드로 전달
    if (link != null && !link.isBlank()) {
      builder.putData("link", link);
    }
    if (type != null && !type.isBlank()) {
      builder.putData("type", type);
    }

    boolean scheduledRun = RUN_PLAN_TYPE.equals(type);
    if (scheduledRun) {
      long expires = java.time.Instant.now().plusSeconds(900).getEpochSecond();
      builder.setAndroidConfig(AndroidConfig.builder().setTtl(900_000).build())
          .setApnsConfig(ApnsConfig.builder().setAps(Aps.builder().build())
              .putHeader("apns-expiration", Long.toString(expires)).build());
    }
    if (isWebPlatform(token.getPlatform())) {
      var web = WebpushConfig.builder()
          .setNotification(WebpushNotification.builder().setTitle(title).setBody(body).build())
          .putHeader("Urgency", "high");
      if (scheduledRun) web.putHeader("TTL", "900");
      builder
          .putData("title", title)
          .putData("body", body)
          .setWebpushConfig(web.build());
    }
    return builder.build();
  }

  private static boolean isWebPlatform(String platform) {
    return platform != null && platform.startsWith("web");
  }

  private static boolean isDeadToken(MessagingErrorCode code) {
    return code == MessagingErrorCode.UNREGISTERED || code == MessagingErrorCode.INVALID_ARGUMENT;
  }
}
