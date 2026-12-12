package com.runrace.backend.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.auth.oauth2.AccessToken;
import com.google.auth.oauth2.GoogleCredentials;
import com.google.firebase.ErrorCode;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import com.runrace.backend.auth.service.AccountExistsOtherProviderException;
import com.runrace.backend.auth.service.FirebaseUserService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.observability.service.ErrorLogService;
import com.runrace.backend.user.repository.AppUserRepository;
import jakarta.servlet.FilterChain;
import java.util.Date;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import tools.jackson.databind.ObjectMapper;

/**
 * 인증 필터 단위 테스트.
 *
 * <p>이 필터는 248줄/분기 30개인데 테스트가 하나도 없었고, 저장소 전체에 MockMvc·
 * SpringBootTest도 없어 어떤 테스트도 이 코드를 태우지 않았다. 여기서 지키려는 것은
 * 무엇보다 <b>인증을 건너뛰는 경로 목록이 의도보다 넓어지지 않는다</b>는 것이다 —
 * 정규식 하나가 느슨해지면 조용히 인증이 뚫린다.
 *
 * <p>필터는 `FirebaseApp.getApps()`가 비어 있으면 토큰을 보기도 전에 401을 낸다.
 * 그래서 토큰 분기를 태우려면 앱이 하나는 등록돼 있어야 한다 — {@link #withFirebaseApp}가
 * 네트워크 없이 가짜 자격증명으로 이름 있는 앱을 잠깐 띄우고 반드시 지운다(전역 상태라
 * 다른 테스트로 새면 안 된다). `FirebaseAuth.getInstance()` 폴백은 기본 앱이 필요해서,
 * 그 경로는 정적 목으로 FirebaseAuth를 바꿔 끼워 확인한다({@link FirebaseIdTokenFallback}).
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class FirebaseAuthFilterTest {

  private static final AtomicInteger APP_SEQ = new AtomicInteger();

  @Mock FirebaseUserService firebaseUserService;
  @Mock JwtService jwtService;
  @Mock ErrorLogService errorLogService;
  @Mock AppUserRepository appUserRepository;
  @Mock FilterChain chain;

  private FirebaseAuthFilter filter() {
    return new FirebaseAuthFilter(
        firebaseUserService, jwtService, errorLogService, appUserRepository, new ObjectMapper());
  }

  @BeforeEach
  void activeJwtSubjectByDefault() {
    when(appUserRepository.existsByIdAndFirebaseUidAndWithdrawnAtIsNull(any(), anyString()))
        .thenReturn(true);
  }

  private static MockHttpServletRequest request(String method, String path) {
    MockHttpServletRequest req = new MockHttpServletRequest(method, path);
    req.setRequestURI(path);
    return req;
  }

  private static MockHttpServletRequest bearer(String method, String path, String token) {
    MockHttpServletRequest req = request(method, path);
    req.addHeader("Authorization", token);
    return req;
  }

  private boolean skipsAuth(String method, String path) {
    return filter().shouldNotFilter(request(method, path));
  }

  interface Body {
    void run() throws Exception;
  }

  /** 네트워크 없이 FirebaseApp을 하나 띄운 상태로 실행하고, 끝나면 반드시 지운다. */
  private static void withFirebaseApp(Body body) throws Exception {
    FirebaseApp app = FirebaseApp.initializeApp(
        FirebaseOptions.builder()
            .setCredentials(GoogleCredentials.create(
                new AccessToken("fake-token", new Date(System.currentTimeMillis() + 3_600_000))))
            .setProjectId("runrace-test")
            .build(),
        "filter-test-" + APP_SEQ.incrementAndGet());
    try {
      body.run();
    } finally {
      app.delete();
    }
  }

  @AfterEach
  void clearContext() {
    AuthContext.clear();
  }

  /**
   * 인증을 아예 건너뛰는 경로. 여기에 새 경로가 붙는 것은 곧 공개 API가 하나 늘어난다는
   * 뜻이므로, 열려야 할 것만 열리는지 양방향으로 확인한다.
   */
  @Nested
  class SkipsAuthEntirely {

    @Test
    void preflightAndNonApiPaths() {
      assertTrue(skipsAuth("OPTIONS", "/api/workouts"));
      assertTrue(skipsAuth("GET", "/health"));
      assertTrue(skipsAuth("GET", "/"));
      assertTrue(skipsAuth("GET", "/api/public/anything"));
    }

    @Test
    void kakaoLoginIsPublicOnPostOnly() {
      assertTrue(skipsAuth("POST", "/api/auth/kakao"));
      // 같은 이메일 안내 뒤 보류 가입 처리(새 계정·취소)도 Firebase 토큰이 없을 때 부른다.
      assertTrue(skipsAuth("POST", "/api/auth/kakao/new-account"));
      assertTrue(skipsAuth("POST", "/api/auth/kakao/pending-cancel"));
      // 같은 경로라도 다른 메서드는 인증을 태워야 한다.
      assertFalse(skipsAuth("GET", "/api/auth/kakao"));
      assertFalse(skipsAuth("GET", "/api/auth/kakao/new-account"));
      // 접두사만 같은 다른 경로는 열리지 않는다.
      assertFalse(skipsAuth("POST", "/api/auth/kakao/other"));
    }

    @Test
    void shareRoutesAreOpenOnGetOnly() {
      assertFalse(skipsAuth("GET", "/api/training-plan/report/7"));
      assertFalse(skipsAuth("GET", "/api/training-plan/report/block"));
      assertFalse(skipsAuth("POST", "/api/training-plan/report/share"));
      assertFalse(skipsAuth("POST", "/api/training-plan/report/revoke"));
      assertTrue(skipsAuth("POST", "/api/training-plan/report/shared"));
      assertTrue(skipsAuth("GET", "/api/share/challenges/3"));

      assertFalse(skipsAuth("POST", "/api/workouts/12/share"));
      assertFalse(skipsAuth("DELETE", "/api/workouts/12/share"));
    }

    /** 공유 경로의 ID는 숫자만이다 — 느슨해지면 하위 경로가 통째로 열린다. */
    @Test
    void shareRoutesRejectNonNumericAndTrailingSegments() {
      assertFalse(skipsAuth("GET", "/api/workouts/abc/share"));
      assertFalse(skipsAuth("GET", "/api/workouts/12/shareX"));
      assertFalse(skipsAuth("GET", "/api/workouts/12/share/secret"));
      assertFalse(skipsAuth("GET", "/api/workouts/12"));
      assertFalse(skipsAuth("GET", "/api/share/challenges/3/members"));
    }

    /**
     * 업로드 이미지는 S3 URL로 바로 서빙되고 /api/uploads에는 GET 핸들러가 없다 — 인증 면제
     * 경로를 남겨두면 나중에 생기는 GET 엔드포인트가 통째로 공개된다.
     */
    @Test
    void uploadRoutesRequireAuth() {
      assertFalse(skipsAuth("GET", "/api/uploads/a/b.png"));
      assertFalse(skipsAuth("POST", "/api/uploads/image"));
    }

    /**
     * 경로 정규화는 서블릿 컨테이너 몫이다 — Tomcat이 `..`를 정규화·거부한 뒤에야 필터가
     * 돈다. 따라서 필터는 정규화된 경로만 본다는 전제로 판정하고, 그 결과가 보호되는지만
     * 확인한다(`/api/public/../admin` → `/api/admin`).
     */
    @Test
    void normalizedTraversalTargetsStayProtected() {
      assertFalse(skipsAuth("GET", "/api/admin/dashboard"));
      assertFalse(skipsAuth("GET", "/api/workouts/12"));
    }

    @Test
    void protectedRoutesStayProtected() {
      assertFalse(skipsAuth("GET", "/api/workouts"));
      assertFalse(skipsAuth("GET", "/api/admin/dashboard"));
      assertFalse(skipsAuth("POST", "/api/workouts/start"));
    }
  }

  /**
   * 토큰이 있으면 인증하되 없어도 통과시키는 경로. 인증 실패가 401이 되면 비회원이
   * 공개 화면을 못 보게 되므로, 체인이 계속 도는지가 핵심이다.
   */
  @Nested
  class OptionalAuthEndpoints {

    @Test
    void publicReadsPassThroughWithoutToken() throws Exception {
      for (String path : new String[] {
          "/api/challenges",
          "/api/challenges/5",
          "/api/challenges/5/workouts",
          "/api/challenges/5/prizes",
          // 운동 공유는 토큰이 있으면 인증을 붙인다 — 가져온 기록은 소유자만 볼 수 있어서.
          "/api/workouts/12/share",
          "/api/crews/discover",
          "/api/crews/9",
      }) {
        FilterChain localChain = org.mockito.Mockito.mock(FilterChain.class);
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter().doFilterInternal(request("GET", path), res, localChain);

        assertEquals(200, res.getStatus(), path + " 은 비회원도 통과해야 한다");
        verify(localChain).doFilter(any(), any());
      }
    }

    @Test
    void clientErrorReportAcceptsAnonymousPost() throws Exception {
      MockHttpServletResponse res = new MockHttpServletResponse();
      filter().doFilterInternal(request("POST", "/api/client-errors"), res, chain);

      assertEquals(200, res.getStatus());
      verify(chain).doFilter(any(), any());
    }

    /** 잘못된 토큰이 붙어도 공개 조회는 막히지 않아야 한다(조용히 익명 처리). */
    @Test
    void invalidTokenStillPassesThrough() throws Exception {
      withFirebaseApp(() -> {
        when(jwtService.verify(anyString())).thenThrow(new RuntimeException("broken"));
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(
            bearer("GET", "/api/challenges/5", "Bearer garbage"), res, chain);

        assertEquals(200, res.getStatus());
        verify(chain).doFilter(any(), any());
      });
    }

    /** 공개 조회라도 유효한 자체 JWT면 인증이 붙어야 한다(로그인 사용자용 필드 때문). */
    @Test
    void validJwtAuthenticatesOnPublicRead() throws Exception {
      withFirebaseApp(() -> {
        AuthPrincipal principal = new AuthPrincipal(UUID.randomUUID(), "uid-1");
        when(jwtService.verify("good")).thenReturn(Optional.of(principal));
        FilterChain capturing = (req, res) ->
            assertEquals(
                Optional.of(principal),
                AuthContext.getOptional(),
                "체인이 도는 동안에는 인증이 붙어 있어야 한다");

        filter().doFilterInternal(
            bearer("GET", "/api/challenges/5", "Bearer good"),
            new MockHttpServletResponse(),
            capturing);
      });
    }

    /** 운동 공유는 소유자 판별을 위해 토큰이 있으면 인증을 붙인다. */
    @Test
    void workoutShareAuthenticatesWhenTokenPresent() throws Exception {
      withFirebaseApp(() -> {
        AuthPrincipal principal = new AuthPrincipal(UUID.randomUUID(), "uid-1");
        when(jwtService.verify("good")).thenReturn(Optional.of(principal));
        FilterChain capturing = (req, res) ->
            assertEquals(Optional.of(principal), AuthContext.getOptional());

        filter().doFilterInternal(
            bearer("GET", "/api/workouts/12/share", "Bearer good"),
            new MockHttpServletResponse(),
            capturing);
      });
    }

    /** 공유 경로의 하위 경로까지 선택 인증으로 열리면 안 된다. */
    @Test
    void workoutShareSubPathsStayProtected() throws Exception {
      MockHttpServletResponse res = new MockHttpServletResponse();
      filter().doFilterInternal(request("GET", "/api/workouts/12/share/secret"), res, chain);

      assertEquals(401, res.getStatus());
      verify(chain, never()).doFilter(any(), any());
    }

    /** 목록은 열려 있어도 쓰기는 인증을 태워야 한다. */
    @Test
    void writesToTheSamePathsAreNotOptional() throws Exception {
      MockHttpServletResponse res = new MockHttpServletResponse();
      filter().doFilterInternal(request("POST", "/api/challenges"), res, chain);

      assertEquals(401, res.getStatus());
      verify(chain, never()).doFilter(any(), any());
    }
  }

  @Nested
  class RequiredAuth {

    @Test
    void missingTokenIsRejected() throws Exception {
      withFirebaseApp(() -> {
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter().doFilterInternal(request("GET", "/api/workouts"), res, chain);

        assertEquals(401, res.getStatus());
        assertTrue(res.getContentAsString().contains("missing_bearer_token"));
        verify(chain, never()).doFilter(any(), any());
      });
    }

    /** Bearer 파싱의 경계 — 접두사가 없거나 값이 비면 "토큰 없음"으로 처리돼야 한다. */
    @Test
    void malformedAuthorizationHeadersCountAsMissing() throws Exception {
      withFirebaseApp(() -> {
        for (String header : new String[] {"", "Basic abc", "bearer lower", "Bearer ", "Bearer    "}) {
          MockHttpServletResponse res = new MockHttpServletResponse();

          filter().doFilterInternal(bearer("GET", "/api/workouts", header), res, chain);

          assertEquals(401, res.getStatus(), "헤더 [" + header + "] 는 미인증이어야 한다");
          assertTrue(
              res.getContentAsString().contains("missing_bearer_token"),
              "헤더 [" + header + "] 는 missing_bearer_token 이어야 한다");
        }
      });
    }

    /** 유효한 자체 JWT는 Firebase 네트워크 호출 없이 통과한다. */
    @Test
    void validJwtPassesWithoutFirebaseLookup() throws Exception {
      withFirebaseApp(() -> {
        AuthPrincipal principal = new AuthPrincipal(UUID.randomUUID(), "uid-1");
        when(jwtService.verify("good")).thenReturn(Optional.of(principal));
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(bearer("GET", "/api/workouts", "Bearer good"), res, chain);

        assertEquals(200, res.getStatus());
        verify(chain).doFilter(any(), any());
        verify(firebaseUserService, never()).upsertAndCreatePrincipal(any(), any(), anyBoolean(), any());
      });
    }

    @Test
    void withdrawnAccountJwtIsRejectedWithoutFirebaseLookup() throws Exception {
      UUID userId = UUID.randomUUID();
      AuthPrincipal principal = new AuthPrincipal(userId, "withdrawn-uid");
      when(jwtService.verify("old-jwt")).thenReturn(Optional.of(principal));
      when(appUserRepository.existsByIdAndFirebaseUidAndWithdrawnAtIsNull(
          userId, "withdrawn-uid"))
          .thenReturn(false);
      MockHttpServletResponse res = new MockHttpServletResponse();

      filter().doFilterInternal(
          bearer("GET", "/api/workouts", "Bearer old-jwt"), res, chain);

      assertEquals(401, res.getStatus());
      assertTrue(res.getContentAsString().contains("account_inactive"));
      verify(chain, never()).doFilter(any(), any());
      verify(firebaseUserService, never()).upsertAndCreatePrincipal(any(), any(), anyBoolean(), any());
    }

    /**
     * 자체 JWT가 아니면 Firebase 폴백으로 넘어간다. 테스트에는 기본 앱이 없어 그 안에서
     * 예외가 나는데, <b>통과가 아니라 401로 떨어져야</b> 한다 — 여기서 조용히 통과하면
     * 보호 구간이 인증 없이 열린다.
     */
    @Test
    void firebaseFallbackFailureIsRejectedNotBypassed() throws Exception {
      withFirebaseApp(() -> {
        when(jwtService.verify(anyString())).thenReturn(Optional.empty());
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(
            bearer("GET", "/api/workouts", "Bearer firebase-token"), res, chain);

        assertEquals(401, res.getStatus());
        assertTrue(res.getContentAsString().contains("auth_failed"));
        verify(chain, never()).doFilter(any(), any());
      });
    }

    /**
     * 자체 JWT는 로컬 HMAC 검증만으로 끝나므로 Firebase Admin이 없어도 통과해야 한다.
     * 예전에는 진입부에서 초기화 여부를 먼저 봐서, Admin 실패 하나로 기존 로그인 사용자까지
     * 전부 401이 됐다.
     */
    @Test
    void validJwtWorksWithoutFirebaseAdmin() throws Exception {
      AuthPrincipal principal = new AuthPrincipal(UUID.randomUUID(), "uid-1");
      when(jwtService.verify("good")).thenReturn(Optional.of(principal));
      MockHttpServletResponse res = new MockHttpServletResponse();

      filter().doFilterInternal(bearer("GET", "/api/workouts", "Bearer good"), res, chain);

      assertEquals(200, res.getStatus());
      verify(chain).doFilter(any(), any());
    }

    /**
     * 자체 JWT가 아니면 Firebase 폴백이 필요한데 Admin이 없다 — 통과가 아니라 401이어야
     * 한다(fail-closed). 이 순서가 뒤집히면 인증 없이 보호 구간이 열린다.
     */
    @Test
    void uninitializedFirebaseRejectsNonJwtToken() throws Exception {
      when(jwtService.verify(anyString())).thenReturn(Optional.empty());
      MockHttpServletResponse res = new MockHttpServletResponse();

      filter().doFilterInternal(
          bearer("GET", "/api/workouts", "Bearer firebase-token"), res, chain);

      assertEquals(401, res.getStatus());
      assertTrue(res.getContentAsString().contains("firebase_admin_not_initialized"));
      verify(chain, never()).doFilter(any(), any());
    }

    /** 토큰 자체가 없으면 Firebase 초기화 여부와 무관하게 missing_bearer_token 이다. */
    @Test
    void missingTokenReportsMissingTokenEvenWithoutFirebase() throws Exception {
      MockHttpServletResponse res = new MockHttpServletResponse();

      filter().doFilterInternal(request("GET", "/api/workouts"), res, chain);

      assertEquals(401, res.getStatus());
      assertTrue(res.getContentAsString().contains("missing_bearer_token"));
    }

    @Test
    void unauthorizedBodyIsJson() throws Exception {
      withFirebaseApp(() -> {
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter().doFilterInternal(request("GET", "/api/workouts"), res, chain);

        assertEquals("application/json", res.getContentType());
        assertEquals(
            "{\"error\":\"unauthorized\",\"code\":\"missing_bearer_token\"}",
            res.getContentAsString());
      });
    }
  }

  /**
   * Firebase ID 토큰 폴백. 서명 검증({@code verifyIdToken(token)})은 로컬이고, 폐기·삭제 확인
   * ({@code verifyIdToken(token, true)})은 Firebase 사용자 조회라 신규 계정을 만들 때만 해야 한다.
   * 탈퇴하면 Firebase 계정이 지워지므로, 탈퇴 직전에 받은 ID 토큰은 그 확인에서 걸려 401이 된다.
   */
  @Nested
  class FirebaseIdTokenFallback {

    private final FirebaseAuth firebaseAuth = org.mockito.Mockito.mock(FirebaseAuth.class);
    private final FirebaseToken decoded = org.mockito.Mockito.mock(FirebaseToken.class);
    private final AuthPrincipal principal = new AuthPrincipal(UUID.randomUUID(), "fb-uid");

    /** 기본 앱이 없는 테스트 환경에서 FirebaseAuth.getInstance()만 가짜로 돌려준다. */
    private void withMockedFirebaseAuth(Body body) throws Exception {
      withFirebaseApp(() -> {
        try (MockedStatic<FirebaseAuth> statics = mockStatic(FirebaseAuth.class)) {
          statics.when(FirebaseAuth::getInstance).thenReturn(firebaseAuth);
          when(jwtService.verify(anyString())).thenReturn(Optional.empty());
          when(firebaseAuth.verifyIdToken("fb-token")).thenReturn(decoded);
          body.run();
        }
      });
    }

    /** 이 uid의 행이 이미 있으면(서비스가 검증 콜백을 부르지 않으면) 네트워크 확인이 없다. */
    @Test
    void existingUserIsNotRecheckedAgainstFirebase() throws Exception {
      withMockedFirebaseAuth(() -> {
        when(firebaseUserService.upsertAndCreatePrincipal(eq(decoded), any(), anyBoolean(), any()))
            .thenReturn(principal);
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(bearer("GET", "/api/workouts", "Bearer fb-token"), res, chain);

        assertEquals(200, res.getStatus());
        verify(chain).doFilter(any(), any());
        verify(firebaseAuth, never()).verifyIdToken("fb-token", true);
      });
    }

    /** 신규 계정 경로에서 부르는 검증 콜백은 같은 토큰을 checkRevoked=true로 다시 검증한다. */
    @Test
    void newAccountCheckVerifiesTheSameTokenWithRevocation() throws Exception {
      withMockedFirebaseAuth(() -> {
        when(firebaseUserService.upsertAndCreatePrincipal(eq(decoded), any(), anyBoolean(), any()))
            .thenAnswer(inv -> {
              inv.getArgument(3, FirebaseUserService.NewAccountTokenCheck.class).verify();
              return principal;
            });
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(bearer("GET", "/api/workouts", "Bearer fb-token"), res, chain);

        assertEquals(200, res.getStatus());
        verify(firebaseAuth).verifyIdToken("fb-token", true);
      });
    }

    /** 탈퇴로 지워진 Firebase 계정의 토큰 — 계정을 만들지 않고 invalid_token 401. */
    @Test
    void deletedAccountTokenIsRejected() throws Exception {
      withMockedFirebaseAuth(() -> {
        when(firebaseAuth.verifyIdToken("fb-token", true)).thenThrow(new FirebaseAuthException(
            ErrorCode.NOT_FOUND, "no user record", null, null, AuthErrorCode.USER_NOT_FOUND));
        when(firebaseUserService.upsertAndCreatePrincipal(eq(decoded), any(), anyBoolean(), any()))
            .thenAnswer(inv -> {
              inv.getArgument(3, FirebaseUserService.NewAccountTokenCheck.class).verify();
              return principal;
            });
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(bearer("GET", "/api/workouts", "Bearer fb-token"), res, chain);

        assertEquals(401, res.getStatus());
        assertTrue(res.getContentAsString().contains("invalid_token"));
        verify(chain, never()).doFilter(any(), any());
        // 토큰 자체 문제(재로그인하면 끝)라 장애 로그로 남기지 않는다.
        verify(errorLogService, never()).recordServiceError(any(), any(), any(), any(), any());
      });
    }

    /** 공개 조회는 같은 상황에서도 익명으로 통과해야 한다(인증만 붙지 않는다). */
    @Test
    void deletedAccountTokenFallsBackToAnonymousOnPublicRead() throws Exception {
      withMockedFirebaseAuth(() -> {
        when(firebaseAuth.verifyIdToken("fb-token", true)).thenThrow(new FirebaseAuthException(
            ErrorCode.NOT_FOUND, "no user record", null, null, AuthErrorCode.USER_NOT_FOUND));
        when(firebaseUserService.upsertAndCreatePrincipal(eq(decoded), any(), anyBoolean(), any()))
            .thenAnswer(inv -> {
              inv.getArgument(3, FirebaseUserService.NewAccountTokenCheck.class).verify();
              return principal;
            });
        FilterChain anonymous = (req, res) -> assertTrue(AuthContext.getOptional().isEmpty());
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(
            bearer("GET", "/api/challenges/5", "Bearer fb-token"), res, anonymous);

        assertEquals(200, res.getStatus());
      });
    }

    /** 같은 이메일 다른 방식 계정 — 계정을 만들지 않고 409와 기존 방식 목록. */
    @Test
    void sameEmailOtherProviderIsA409WithProviders() throws Exception {
      withMockedFirebaseAuth(() -> {
        when(firebaseUserService.upsertAndCreatePrincipal(eq(decoded), any(), anyBoolean(), any()))
            .thenThrow(new AccountExistsOtherProviderException(java.util.List.of("kakao", "google")));
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(bearer("POST", "/api/auth/login", "Bearer fb-token"), res, chain);

        assertEquals(409, res.getStatus());
        assertEquals("application/json", res.getContentType());
        assertEquals(
            "{\"error\":\"account_exists_other_provider\",\"providers\":[\"kakao\",\"google\"]}",
            res.getContentAsString());
        verify(chain, never()).doFilter(any(), any());
        verify(errorLogService, never()).recordServiceError(any(), any(), any(), any(), any());
      });
    }

    /** "새 계정으로 시작" 표시는 로그인 교환(POST /api/auth/login)에서만 서비스로 넘어간다. */
    @Test
    void newAccountHeaderOnlyCountsOnLoginExchange() throws Exception {
      withMockedFirebaseAuth(() -> {
        when(firebaseUserService.upsertAndCreatePrincipal(eq(decoded), any(), anyBoolean(), any()))
            .thenReturn(principal);

        MockHttpServletRequest login = bearer("POST", "/api/auth/login", "Bearer fb-token");
        login.addHeader(FirebaseAuthFilter.CREATE_NEW_ACCOUNT_HEADER, "true");
        filter().doFilterInternal(login, new MockHttpServletResponse(), chain);
        verify(firebaseUserService).upsertAndCreatePrincipal(eq(decoded), any(), eq(true), any());

        MockHttpServletRequest other = bearer("GET", "/api/me", "Bearer fb-token");
        other.addHeader(FirebaseAuthFilter.CREATE_NEW_ACCOUNT_HEADER, "true");
        filter().doFilterInternal(other, new MockHttpServletResponse(), chain);
        MockHttpServletRequest plain = bearer("POST", "/api/auth/login", "Bearer fb-token");
        filter().doFilterInternal(plain, new MockHttpServletResponse(), chain);
        verify(firebaseUserService, org.mockito.Mockito.times(2))
            .upsertAndCreatePrincipal(eq(decoded), any(), eq(false), any());
      });
    }

    /** 탈퇴한 uid의 남은 세션 — 재생성 없이 401 account_withdrawn(장애 로그 아님). */
    @Test
    void withdrawnUidSessionIsRejected() throws Exception {
      withMockedFirebaseAuth(() -> {
        when(firebaseUserService.upsertAndCreatePrincipal(eq(decoded), any(), anyBoolean(), any()))
            .thenThrow(ApiException.unauthorized("account_withdrawn"));
        MockHttpServletResponse res = new MockHttpServletResponse();

        filter().doFilterInternal(bearer("POST", "/api/auth/login", "Bearer fb-token"), res, chain);

        assertEquals(401, res.getStatus());
        assertEquals(
            "{\"error\":\"unauthorized\",\"code\":\"account_withdrawn\"}",
            res.getContentAsString());
        verify(chain, never()).doFilter(any(), any());
        verify(errorLogService, never()).recordServiceError(any(), any(), any(), any(), any());
      });
    }
  }

  /**
   * AuthContext는 ThreadLocal이다. 요청이 끝나며 비우지 않으면 스레드를 재사용하는 다음
   * 요청이 앞 사용자의 인증을 물려받는다 — 계정 간 데이터 유출로 직결된다.
   */
  @Nested
  class ContextCleanup {

    @Test
    void clearedAfterSuccessfulRequest() throws Exception {
      withFirebaseApp(() -> {
        when(jwtService.verify("good"))
            .thenReturn(Optional.of(new AuthPrincipal(UUID.randomUUID(), "uid-1")));

        filter().doFilterInternal(
            bearer("GET", "/api/workouts", "Bearer good"), new MockHttpServletResponse(), chain);

        assertTrue(AuthContext.getOptional().isEmpty());
      });
    }

    @Test
    void clearedAfterRejectedRequest() throws Exception {
      AuthContext.set(new AuthPrincipal(UUID.randomUUID(), "stale"));

      filter().doFilterInternal(
          request("GET", "/api/workouts"), new MockHttpServletResponse(), chain);

      assertTrue(AuthContext.getOptional().isEmpty());
    }

    /** 체인이 던져도 비워야 한다. */
    @Test
    void clearedWhenChainThrows() throws Exception {
      withFirebaseApp(() -> {
        when(jwtService.verify("good"))
            .thenReturn(Optional.of(new AuthPrincipal(UUID.randomUUID(), "uid-1")));
        org.mockito.Mockito.doThrow(new RuntimeException("downstream"))
            .when(chain).doFilter(any(), any());

        filter().doFilterInternal(
            bearer("GET", "/api/workouts", "Bearer good"), new MockHttpServletResponse(), chain);

        assertTrue(AuthContext.getOptional().isEmpty());
      });
    }
  }

  /**
   * 처음 가입할 때 정할 언어 — 화면 언어 헤더(지금 앱). 헤더가 없으면 이전 앱이라 Accept-Language의 첫 지원 언어,
   * 그것도 없으면 이전 앱의 기본 화면 언어(ko).
   */
  @Nested
  class PreferredLang {
    @Test
    void uiLocaleHeaderWins() {
      MockHttpServletRequest req = request("POST", "/api/auth/login");
      req.addHeader(FirebaseAuthFilter.UI_LOCALE_HEADER, "ko");
      req.addHeader("Accept-Language", "en-US,en;q=0.9");
      assertEquals("ko", FirebaseAuthFilter.preferredLang(req));
    }

    @Test
    void unsupportedUiLocaleFallsBackToDefaultLanguage() {
      MockHttpServletRequest req = request("POST", "/api/auth/login");
      req.addHeader(FirebaseAuthFilter.UI_LOCALE_HEADER, "de");
      req.addHeader("Accept-Language", "ja;q=0.8");
      assertEquals(null, FirebaseAuthFilter.preferredLang(req));
    }

    @Test
    void legacyAppUsesFirstSupportedAcceptLanguage() {
      MockHttpServletRequest req = request("POST", "/api/auth/login");
      req.addHeader("Accept-Language", "fr-FR,fr;q=0.9,ja;q=0.8");
      assertEquals("ja", FirebaseAuthFilter.preferredLang(req));
    }

    @Test
    void legacyAppWithoutSupportedLanguageMatchesItsKoreanScreen() {
      MockHttpServletRequest req = request("POST", "/api/auth/login");
      req.addHeader("Accept-Language", "de-DE,fr;q=0.9");
      assertEquals("ko", FirebaseAuthFilter.preferredLang(req));
      assertEquals("ko", FirebaseAuthFilter.preferredLang(request("POST", "/api/auth/login")));
    }
  }
}
