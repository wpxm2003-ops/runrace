package com.runrace.backend.auth.service;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.FirebaseAuth;
import com.runrace.backend.auth.service.KakaoPendingSignupStore.PendingKakaoSignup;
import com.runrace.backend.auth.service.UserProvisioningService.LoginIdentity;
import com.runrace.backend.common.ApiException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * 카카오 OAuth 코드를 Firebase Custom Token으로 교환한다.
 *
 * <p>흐름:
 * <ol>
 *   <li>카카오 토큰 엔드포인트에서 authorization code → access token 교환</li>
 *   <li>카카오 사용자 정보 API로 프로필 조회</li>
 *   <li>users 테이블에 upsert (firebase_uid = "kakao:{kakaoId}") — 같은 이메일 다른 방식 계정이 있으면 409 안내</li>
 *   <li>Firebase Admin SDK로 Custom Token 발급 → 프론트가 signInWithCustomToken으로 세션 생성</li>
 * </ol>
 */
@Service
public class KakaoAuthService {
  private static final Logger log = LoggerFactory.getLogger(KakaoAuthService.class);
  private static final String TOKEN_URL = "https://kauth.kakao.com/oauth/token";
  private static final String USERINFO_URL = "https://kapi.kakao.com/v2/user/me";

  @Value("${runrace.auth.kakao.rest-api-key:}")
  private String restApiKey;

  private final UserProvisioningService userProvisioningService;
  private final KakaoPendingSignupStore pendingSignupStore;
  private final ObjectMapper objectMapper;
  /** 카카오 연결 수립 한도. 넘기면 로그인 요청 스레드가 무한정 묶이지 않게 실패로 끝낸다. */
  private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(3);
  /** 요청 하나(응답 헤더 수신까지)의 한도. */
  private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(5);

  private final HttpClient httpClient =
      HttpClient.newBuilder().connectTimeout(CONNECT_TIMEOUT).build();

  public KakaoAuthService(
      UserProvisioningService userProvisioningService,
      KakaoPendingSignupStore pendingSignupStore,
      ObjectMapper objectMapper) {
    this.userProvisioningService = userProvisioningService;
    this.pendingSignupStore = pendingSignupStore;
    this.objectMapper = objectMapper;
  }

  /**
   * 카카오 authorization code를 받아 Firebase Custom Token을 반환한다.
   *
   * <p>같은 이메일이라고 다른 방식의 계정으로 로그인시키지 않는다. kakao:{id} 계정이 없고 같은 인증
   * 이메일의 활성 계정이 다른 방식으로 있으면 409 account_exists_other_provider와 함께 보류 가입
   * 토큰을 준다 — 인가 코드는 이미 썼으므로 "새 계정으로 시작"은 {@link #createPendingAccount}로 잇는다.
   *
   * @throws ApiException 설정 오류 또는 카카오 API 실패 시
   */
  public String exchangeCodeForCustomToken(String code, String redirectUri) {
    requireKakaoReady();

    try {
      String accessToken = exchangeCode(code, redirectUri);
      KakaoUser kakaoUser = getUserInfo(accessToken);

      String firebaseUid = "kakao:" + kakaoUser.id();
      try {
        provision(firebaseUid, kakaoUser.email(), kakaoUser.nickname(), kakaoUser.emailVerified(), false);
      } catch (AccountExistsOtherProviderException e) {
        // 안내는 인증된 이메일일 때만 온다 — 보류 가입에는 그 이메일만 남긴다.
        String token = pendingSignupStore.issue(new PendingKakaoSignup(
            firebaseUid, kakaoUser.email(), kakaoUser.nickname()));
        throw e.withPendingSignupToken(token);
      }
      return FirebaseAuth.getInstance().createCustomToken(firebaseUid);
    } catch (ApiException e) {
      throw e;
    } catch (HttpTimeoutException e) {
      // 카카오 지연은 서버 결함이 아니라 외부 의존 장애 — 스택 없이 경고만 남긴다.
      log.warn("Kakao auth timed out: {}", e.getMessage());
      throw ApiException.badRequest("kakao_auth_failed");
    } catch (Exception e) {
      log.error("Kakao auth failed", e);
      throw ApiException.badRequest("kakao_auth_failed");
    }
  }

  /**
   * 안내 창에서 "새 계정으로 시작"을 고른 뒤 — 보류 가입 토큰을 한 번 써서 새 카카오 계정을 만들고
   * 커스텀 토큰을 준다. 같은 이메일 계정이 하나 더 생긴다.
   *
   * @throws ApiException 400 pending_signup_invalid — 만료·재사용·위조 토큰
   */
  public String createPendingAccount(String pendingSignupToken) {
    // 설정이 깨져 있으면 토큰을 소모하기 전에 실패한다.
    requireKakaoReady();
    PendingKakaoSignup signup = pendingSignupStore.consume(pendingSignupToken);
    provision(signup.firebaseUid(), signup.email(), signup.displayName(), signup.email() != null, true);
    try {
      return FirebaseAuth.getInstance().createCustomToken(signup.firebaseUid());
    } catch (Exception e) {
      // 계정은 이미 만들어졌다 — 카카오 로그인을 다시 하면 기존 계정으로 들어온다.
      log.error("Kakao pending signup token issue failed", e);
      throw ApiException.badRequest("kakao_auth_failed");
    }
  }

  /** "원래 방법으로 로그인"을 고르면 보류 가입을 버린다. */
  public void discardPendingAccount(String pendingSignupToken) {
    pendingSignupStore.discard(pendingSignupToken);
  }

  /**
   * 카카오 로그인 프로비저닝. 카카오 OAuth를 방금 통과한 로그인이라 인증 시각은 지금이다 — 탈퇴한
   * 카카오 계정으로 다시 가입하는 것은 막지 않는다(남은 세션이 아니라 새 로그인이다).
   * 카카오는 사실상 한국 사용자 → 닉네임/언어 기본값 ko. 이후 LanguageSync가 lang_cd를 갱신한다.
   */
  private void provision(
      String firebaseUid, String email, String nickname, boolean emailVerified, boolean createNew) {
    userProvisioningService.upsert(
        new LoginIdentity(firebaseUid, email, nickname, "kakao", emailVerified, Instant.now(), createNew),
        "ko");
  }

  /** 카카오 REST 키 설정·Firebase Admin 초기화 여부를 확인한다. */
  private void requireKakaoReady() {
    if (restApiKey == null || restApiKey.isBlank()) {
      throw ApiException.badRequest("kakao_not_configured");
    }
    if (FirebaseApp.getApps().isEmpty()) {
      throw ApiException.badRequest("firebase_admin_not_initialized");
    }
  }

  /** authorization code → Kakao access token */
  private String exchangeCode(String code, String redirectUri) throws Exception {
    String body = "grant_type=authorization_code"
        + "&client_id=" + restApiKey
        + "&redirect_uri=" + URLEncoder.encode(redirectUri, StandardCharsets.UTF_8)
        + "&code=" + URLEncoder.encode(code, StandardCharsets.UTF_8);

    HttpRequest request = HttpRequest.newBuilder()
        .uri(URI.create(TOKEN_URL))
        .timeout(REQUEST_TIMEOUT)
        .header("Content-Type", "application/x-www-form-urlencoded;charset=utf-8")
        .POST(HttpRequest.BodyPublishers.ofString(body))
        .build();

    HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
    JsonNode json = objectMapper.readTree(response.body());

    if (json.has("error")) {
      log.warn("Kakao token exchange error: {} — {}", json.path("error").asText(), json.path("error_description").asText());
      throw ApiException.badRequest("kakao_token_exchange_failed");
    }
    return json.get("access_token").asText();
  }

  /** Kakao access token → 사용자 프로필 */
  private KakaoUser getUserInfo(String accessToken) throws Exception {
    HttpRequest request = HttpRequest.newBuilder()
        .uri(URI.create(USERINFO_URL))
        .timeout(REQUEST_TIMEOUT)
        .header("Authorization", "Bearer " + accessToken)
        .header("Content-Type", "application/x-www-form-urlencoded;charset=utf-8")
        .GET()
        .build();

    HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
    JsonNode json = objectMapper.readTree(response.body());

    if (json.has("code") && json.get("code").asInt() < 0) {
      log.warn("Kakao userinfo error: {} — {}", json.path("code").asText(), json.path("msg").asText());
      throw ApiException.badRequest("kakao_userinfo_failed");
    }

    JsonNode idNode = json.get("id");
    if (idNode == null) {
      log.warn("Kakao userinfo response missing 'id': {}", response.body());
      throw ApiException.badRequest("kakao_userinfo_failed");
    }

    String id = idNode.asText();
    JsonNode account = json.path("kakao_account");
    String email = account.path("email").asText(null);
    boolean emailVerified = account.path("is_email_verified").asBoolean(false);
    JsonNode profile = account.path("profile");
    String nickname = profile.path("nickname").asText(null);

    return new KakaoUser(id, email, nickname, emailVerified);
  }

  public record KakaoUser(String id, String email, String nickname, boolean emailVerified) {}
}
