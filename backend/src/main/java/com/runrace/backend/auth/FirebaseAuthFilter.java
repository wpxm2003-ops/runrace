package com.runrace.backend.auth;

import com.google.firebase.ErrorCode;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import com.runrace.backend.auth.service.AccountExistsOtherProviderException;
import com.runrace.backend.auth.service.FirebaseUserService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.ApiExceptionHandler;
import com.runrace.backend.common.PathPatterns;
import com.runrace.backend.common.SupportedLanguages;
import com.runrace.backend.observability.RequestIdFilter;
import com.runrace.backend.observability.service.ErrorLogService;
import com.runrace.backend.user.repository.AppUserRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.ObjectMapper;

/**
 * 모든 {@code /api/**} 요청(공개 경로 제외)에 Firebase ID 토큰 인증을 적용한다.
 *
 * <p>인증에 성공하면 {@link AuthContext}에 주체를 심고, 요청 종료 시 항상 비운다.
 * 공개 챌린지 조회({@code GET /api/challenges}, {@code GET /api/challenges/{id}})는
 * 토큰이 있으면 선택적으로 인증해 "내 소유 여부" 같은 부가 정보를 노출한다.
 */
@Component
@RequiredArgsConstructor
public class FirebaseAuthFilter extends OncePerRequestFilter {
  private static final Logger log = LoggerFactory.getLogger(FirebaseAuthFilter.class);
  private static final String BEARER_PREFIX = "Bearer ";
  private static final Pattern CHALLENGE_DETAIL =
      Pattern.compile("^/api/challenges/" + PathPatterns.ID + "$");
  private static final Pattern CHALLENGE_WORKOUTS =
      Pattern.compile("^/api/challenges/" + PathPatterns.ID + "/workouts$");
  /** 경품명 목록은 전체 공개(이미지는 별도 게이트 엔드포인트). */
  private static final Pattern CHALLENGE_PRIZES =
      Pattern.compile("^/api/challenges/" + PathPatterns.ID + "/prizes$");
  private static final Pattern WORKOUT_SHARE =
      Pattern.compile("^/api/workouts/" + PathPatterns.ID + "/share$");
  /** NSM 블록(직전 재측정→이번 재측정) 리포트 — 링크 공유용, 사용자 식별 정보 미포함. */
  private static final Pattern NSM_BLOCK_REPORT =
      Pattern.compile("^/api/training-plan/report/" + PathPatterns.ID + "$");
  private static final Pattern CHALLENGE_SHARE_PAGE =
      Pattern.compile("^/api/share/challenges/" + PathPatterns.ID + "$");
  /** 크루 발견 목록·공개 상세 — 비회원도 구경 가능, 로그인 상태면 내 신청 상태를 함께 내려준다. */
  private static final Pattern CREW_DETAIL =
      Pattern.compile("^/api/crews/" + PathPatterns.ID + "$");

  /** 카카오 로그인·보류 가입 처리 — Firebase 토큰 없이 호출되는 공개 엔드포인트(POST만). */
  private static final Set<String> KAKAO_PUBLIC_POSTS = Set.of(
      "/api/auth/kakao", "/api/auth/kakao/new-account", "/api/auth/kakao/pending-cancel");
  /**
   * 같은 이메일 안내 창에서 "새 계정으로 시작"을 고른 재요청 표시. 로그인 교환
   * ({@code POST /api/auth/login})에서만 읽는다 — 다른 요청이 우연히 계정을 만들지 않게.
   */
  public static final String CREATE_NEW_ACCOUNT_HEADER = "X-Runrace-New-Account";
  /** 프런트의 지금 화면 언어 — 처음 가입할 때 닉네임·사용자 언어를 이 언어로 정한다. */
  public static final String UI_LOCALE_HEADER = "X-Runrace-Locale";
  /** 화면 언어 헤더를 보내지 않는 이전 버전 앱의 기본 화면 언어. */
  private static final String LEGACY_CLIENT_LANG = "ko";

  private final FirebaseUserService firebaseUserService;
  private final JwtService jwtService;
  private final ErrorLogService errorLogService;
  private final AppUserRepository appUserRepository;
  private final ObjectMapper objectMapper;

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
      return true;
    }
    String path = request.getRequestURI();
    // 카카오 로그인은 Firebase 토큰 없이 호출되는 공개 엔드포인트
    if ("POST".equalsIgnoreCase(request.getMethod()) && KAKAO_PUBLIC_POSTS.contains(path)) {
      return true;
    }
    if ("GET".equalsIgnoreCase(request.getMethod()) && NSM_BLOCK_REPORT.matcher(path).matches()) {
      return true;
    }
    if ("GET".equalsIgnoreCase(request.getMethod()) && CHALLENGE_SHARE_PAGE.matcher(path).matches()) {
      return true;
    }
    return !path.startsWith("/api/") || path.startsWith("/api/public/");
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
      throws ServletException, IOException {
    try {
      if (isOptionalAuthEndpoint(request)) {
        authenticateOptionally(request);
        filterChain.doFilter(request, response);
        return;
      }

      Optional<String> authError = authenticateRequired(request);
      if (authError.isPresent()) {
        unauthorized(response, authError.get());
        return;
      }
      filterChain.doFilter(request, response);
    } catch (FirebaseAuthException e) {
      logTokenFailure(e, request);
      unauthorized(response, "invalid_token");
    } catch (AccountExistsOtherProviderException e) {
      // 같은 이메일의 다른 방식 계정 — 계정을 만들지 않고 안내(409). 클라이언트가 안내 창을 띄운다.
      accountExists(response, e);
    } catch (ApiException e) {
      // 탈퇴한 uid의 남은 세션 — 재생성하지 않고 401. 그 밖의 도메인 거절은 예전처럼 처리한다.
      if (!"account_withdrawn".equals(e.code())) {
        logUnexpectedFailure(e, request);
        unauthorized(response, "auth_failed");
        return;
      }
      unauthorized(response, e.code());
    } catch (ServletException | IOException e) {
      throw e;
    } catch (Exception e) {
      logUnexpectedFailure(e, request);
      unauthorized(response, "auth_failed");
    } finally {
      AuthContext.clear();
    }
  }

  private void logTokenFailure(FirebaseAuthException e, HttpServletRequest request) {
    // 만료·폐기·형식 오류 토큰은 세션이 오래된 정상 상황(재로그인하면 해결)이라 수집하지 않는다.
    // 구글 인증서 조회 실패 등 인프라 장애만 남긴다 — 그것만 우리가 조치할 수 있는 문제다.
    if (isInfraFailure(e)) {
      log.warn("Firebase token verification failed: {}", e.getMessage());
      errorLogService.recordServiceError(
          "firebase",
          e.getErrorCode() != null ? e.getErrorCode().name() : "UNKNOWN",
          e.getMessage(), null,
          request.getMethod() + " " + request.getRequestURI() + " | req:" + RequestIdFilter.current());
    } else {
      log.debug("Firebase token rejected: {}", e.getMessage());
    }
  }

  private void logUnexpectedFailure(Exception e, HttpServletRequest request) {
    log.error("Auth filter error on {}", request.getRequestURI(), e);
    errorLogService.recordServiceError(
        "firebase", "auth_filter_error", e.getMessage(),
        ErrorLogService.stackTraceOf(e),
        request.getMethod() + " " + request.getRequestURI() + " | req:" + RequestIdFilter.current());
  }

  /** 인증을 강제한다. 실패하면 401 에러 코드를 담아 반환, 성공하면 empty. */
  private Optional<String> authenticateRequired(HttpServletRequest request)
      throws FirebaseAuthException {
    Optional<String> token = bearerToken(request);
    if (token.isEmpty()) {
      return Optional.of("missing_bearer_token");
    }
    return authenticate(token.get(), preferredLang(request), wantsNewAccount(request));
  }

  /** 로그인 교환 요청에 "새 계정으로 시작" 표시가 붙었는지. */
  private static boolean wantsNewAccount(HttpServletRequest request) {
    return "POST".equalsIgnoreCase(request.getMethod())
        && "/api/auth/login".equals(request.getRequestURI())
        && "true".equalsIgnoreCase(request.getHeader(CREATE_NEW_ACCOUNT_HEADER));
  }

  /** 토큰이 유효하면 인증하고, 아니면 조용히 익명으로 통과시킨다. */
  private void authenticateOptionally(HttpServletRequest request) {
    bearerToken(request)
        .ifPresent(
            token -> {
              try {
                authenticate(token, preferredLang(request), false);
              } catch (Exception e) {
                log.debug("Optional auth skipped for {}: {}", request.getRequestURI(), e.getMessage());
              }
            });
  }

  /**
   * 토큰으로 인증한다. 실패 사유 코드를 돌려주고, 성공이면 빈 값이다.
   *
   * <p>Firebase Admin 초기화 여부는 <b>폴백 직전에만</b> 본다. 예전에는 진입부에서 먼저
   * 검사해서, 로컬 HMAC 검증만으로 끝나는 자체 JWT 보유자까지 Admin 초기화 실패 하나로
   * 전부 401이 됐다 — 기존 로그인 사용자를 살릴 수 있는 상황에서 못 살리는 구조였다.
   * 자체 JWT 검증은 서명·발급자·클레임을 모두 확인하고 어떤 예외도 빈 값으로 떨어뜨리므로
   * (JwtService.verify), 순서를 바꿔도 통과 조건은 그대로다.
   */
  private Optional<String> authenticate(String token, String langHint, boolean createNewAccount)
      throws FirebaseAuthException {
    // 자체 JWT는 Firebase 네트워크 없이 검증하되, 현재도 같은 활성 계정인지는 로컬 DB에서
    // 확인한다. 서명만 확인하면 탈퇴 직전에 발급한 토큰이 만료일까지 계속 살아남는다.
    var jwtPrincipal = jwtService.verify(token);
    if (jwtPrincipal.isPresent()) {
      var principal = jwtPrincipal.get();
      if (!appUserRepository.existsByIdAndFirebaseUidAndWithdrawnAtIsNull(
          principal.userId(), principal.firebaseUid())) {
        return Optional.of("account_inactive");
      }
      AuthContext.set(principal);
      return Optional.empty();
    }
    // Firebase ID 토큰 폴백 (최초 로그인, 토큰 만료 후 재발급 시)
    if (FirebaseApp.getApps().isEmpty()) {
      return Optional.of("firebase_admin_not_initialized");
    }
    FirebaseAuth firebaseAuth = FirebaseAuth.getInstance();
    FirebaseToken decoded = firebaseAuth.verifyIdToken(token);
    // 폐기·삭제 확인(checkRevoked)은 Firebase 사용자 조회라 네트워크를 탄다. 이 uid의 행이 없어
    // 계정을 새로 만들 때만 부른다 — 탈퇴 직후 남은 ID 토큰이 빈 계정을 다시 만드는 것을 막는다.
    AuthContext.set(firebaseUserService.upsertAndCreatePrincipal(
        decoded, langHint, createNewAccount, () -> firebaseAuth.verifyIdToken(token, true)));
    return Optional.empty();
  }

  /**
   * 최초 가입 시 닉네임·언어를 정할 언어(기존 사용자에겐 무시됨). 프런트가 보낸 지금 화면 언어를 쓴다.
   *
   * <p>헤더가 없으면 이전 버전 앱(웹 번들)이다. Accept-Language 목록에서 처음 나오는 지원 언어를 쓰고
   * ([fr, en]이면 en), 하나도 없으면 그 앱이 화면에 쓰는 기본 언어인 한국어로 정한다 — 이전 앱은 지원 언어가
   * 없는 기기에서 한국어로 보이고 그 값을 서버에 동기화하므로, 영어 닉네임에 한국어 계정이 섞이지 않게.
   */
  static String preferredLang(HttpServletRequest request) {
    String uiLocale = request.getHeader(UI_LOCALE_HEADER);
    if (uiLocale != null) {
      // 지금 앱은 지원 언어만 보낸다. 다른 값이면 가입 기본 언어(영어)로.
      return SupportedLanguages.isSupported(uiLocale) ? uiLocale : null;
    }
    // Accept-Language가 없으면 서블릿이 서버 기본 로케일을 돌려준다 — 그건 사용자 선호가 아니라 보지 않는다.
    if (request.getHeader(HttpHeaders.ACCEPT_LANGUAGE) != null) {
      for (Locale locale : Collections.list(request.getLocales())) {
        if (SupportedLanguages.isSupported(locale.getLanguage())) return locale.getLanguage();
      }
    }
    return LEGACY_CLIENT_LANG;
  }

  private Optional<String> bearerToken(HttpServletRequest request) {
    String header = Optional.ofNullable(request.getHeader(HttpHeaders.AUTHORIZATION)).orElse("");
    if (!header.startsWith(BEARER_PREFIX)) {
      return Optional.empty();
    }
    String token = header.substring(BEARER_PREFIX.length()).trim();
    return token.isEmpty() ? Optional.empty() : Optional.of(token);
  }

  /** 토큰이 있으면 인증하되 없어도 통과시키는 엔드포인트. */
  private boolean isOptionalAuthEndpoint(HttpServletRequest request) {
    return isPublicChallengeRead(request)
        || isPublicCrewRead(request)
        || isPublicWorkoutShare(request)
        || isClientErrorReport(request);
  }

  /**
   * 운동 공유 조회는 비회원도 열 수 있지만, 가져온(Health Connect) 기록은 소유자에게만 보여야 해서
   * 토큰이 있으면 인증을 붙인다(WorkoutQueryService.getForShare).
   */
  private boolean isPublicWorkoutShare(HttpServletRequest request) {
    return "GET".equalsIgnoreCase(request.getMethod())
        && WORKOUT_SHARE.matcher(request.getRequestURI()).matches();
  }

  private boolean isPublicChallengeRead(HttpServletRequest request) {
    if (!"GET".equalsIgnoreCase(request.getMethod())) {
      return false;
    }
    String path = request.getRequestURI();
    return "/api/challenges".equals(path)
        || CHALLENGE_DETAIL.matcher(path).matches()
        || CHALLENGE_WORKOUTS.matcher(path).matches()
        || CHALLENGE_PRIZES.matcher(path).matches();
  }

  /** 크루 발견 목록(/api/crews/discover)·공개 상세(/api/crews/{id})는 비회원도 조회 가능. */
  private boolean isPublicCrewRead(HttpServletRequest request) {
    if (!"GET".equalsIgnoreCase(request.getMethod())) {
      return false;
    }
    String path = request.getRequestURI();
    return "/api/crews/discover".equals(path) || CREW_DETAIL.matcher(path).matches();
  }

  /** 프론트 에러 보고는 비로그인 상태에서도 보낼 수 있어야 한다. */
  private boolean isClientErrorReport(HttpServletRequest request) {
    return "POST".equalsIgnoreCase(request.getMethod())
        && "/api/client-errors".equals(request.getRequestURI());
  }

  /** 우리가 조치할 수 있는 인프라 장애로 볼 Firebase 오류 등급. 토큰 자체 문제는 여기 없다. */
  private static final Set<ErrorCode> INFRA_ERROR_CODES = Set.of(
      ErrorCode.INTERNAL, ErrorCode.UNAVAILABLE, ErrorCode.DEADLINE_EXCEEDED, ErrorCode.UNKNOWN);

  /**
   * 인증 실패가 인프라 장애인지(= error_log에 남길 가치가 있는지).
   * 만료·폐기·형식 오류 토큰은 false — 유저가 재로그인하면 끝나는 정상 흐름이다.
   */
  private static boolean isInfraFailure(FirebaseAuthException e) {
    if (e.getAuthErrorCode() == AuthErrorCode.CERTIFICATE_FETCH_FAILED) return true;
    ErrorCode code = e.getErrorCode();
    return code != null && INFRA_ERROR_CODES.contains(code);
  }

  /** 같은 이메일 안내 — ApiExceptionHandler와 같은 409 본문(record)을 그대로 직렬화한다. */
  private void accountExists(HttpServletResponse response, AccountExistsOtherProviderException e)
      throws IOException {
    response.setStatus(e.status().value());
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    objectMapper.writeValue(response.getWriter(), new ApiExceptionHandler.AccountExistsError(
        e.code(), RequestIdFilter.current(), e.providers(), e.pendingSignupToken()));
  }

  private void unauthorized(HttpServletResponse response, String code) throws IOException {
    response.setStatus(401);
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    response.getWriter().write("{\"error\":\"unauthorized\",\"code\":\"" + code + "\"}");
  }
}
