package com.runrace.backend.common;

import com.runrace.backend.auth.AuthContext;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.auth.service.AccountExistsOtherProviderException;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.runrace.backend.observability.service.ErrorLogService;
import com.runrace.backend.observability.RequestIdFilter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.support.MissingServletRequestPartException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * 모든 컨트롤러 예외를 {@code {"error": code, "requestId": ...}} JSON 한 가지 형태로 직렬화한다.
 *
 * <p>도메인 예외는 자신이 가진 상태 코드로, 엔티티 조회 실패는 404로, Spring MVC의 요청 단계
 * 거절(파라미터 누락·형식 오류·업로드 한도 등)은 해당 4xx로, 그 외 예기치 못한
 * 예외는 스택트레이스를 로그·DB(error_log)에 남기고 500으로 응답한다(내부 구현 노출 방지).
 * requestId는 사용자가 본 에러를 로그/DB 행과 연결하는 추적 키다.
 */
@RestControllerAdvice
@RequiredArgsConstructor
public class ApiExceptionHandler {
  private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

  private final ErrorLogService errorLogService;

  public record ApiError(String error, String requestId) {}

  /** 같은 이메일 계정 안내(409) — 기존 로그인 방식과(카카오면) 보류 가입 토큰을 함께 준다. */
  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record AccountExistsError(
      String error, String requestId, List<String> providers, String pendingSignupToken) {}

  /**
   * error_log 수집 대상인 4xx 코드(opt-in). 기본은 비어 있다.
   *
   * <p>4xx는 서버가 규칙대로 거절한 정상 플로우라(권한 없음·중복·정원 초과·쿨다운 등) 고칠 대상이
   * 아니어서 수집하지 않는다. 특정 코드를 한시적으로 관찰해야 할 때만 여기에 추가한다
   * (예: 관리자 API 탐색 시도 감시).
   */
  private static final Set<String> WATCHED_CODES = Set.of();

  /**
   * 서버 결함(5xx)만 error_log에 남긴다. 4xx는 WATCHED_CODES에 명시한 것만 예외적으로 수집한다
   * — 코드가 100개를 넘어 제외 목록을 유지하는 방식은 새 코드가 생길 때마다 누락된다.
   */
  @ExceptionHandler(ApiException.class)
  public ResponseEntity<ApiError> handleApiException(ApiException e, HttpServletRequest request) {
    if (e.status().is5xxServerError() || WATCHED_CODES.contains(e.code())) {
      UUID userId = AuthContext.getOptional().map(AuthPrincipal::userId).orElse(null);
      errorLogService.recordApiError(
          e.code(),
          request.getMethod() + " " + request.getRequestURI(),
          userId,
          RequestIdFilter.current());
    }
    return ResponseEntity.status(e.status()).body(error(e.code()));
  }

  @ExceptionHandler(AccountExistsOtherProviderException.class)
  public ResponseEntity<AccountExistsError> handleAccountExists(AccountExistsOtherProviderException e) {
    return ResponseEntity.status(e.status()).body(new AccountExistsError(
        e.code(), RequestIdFilter.current(), e.providers(), e.pendingSignupToken()));
  }

  /** {@code Optional.orElseThrow()} 등 엔티티 미존재. */
  @ExceptionHandler(NoSuchElementException.class)
  public ResponseEntity<ApiError> handleNotFound(NoSuchElementException e) {
    return ResponseEntity.status(HttpStatus.NOT_FOUND).body(error("not_found"));
  }

  /** 잘못된/깨진 요청 본문은 클라이언트 실수이므로 400으로(에러 로그에 적재하지 않음). */
  @ExceptionHandler(HttpMessageNotReadableException.class)
  public ResponseEntity<ApiError> handleUnreadable(HttpMessageNotReadableException e) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error("malformed_request"));
  }

  /** 잘못된 날짜/시간 형식(클라이언트 입력 파싱 실패)은 400으로(500·에러로그 방지). */
  @ExceptionHandler(DateTimeParseException.class)
  public ResponseEntity<ApiError> handleDateParse(DateTimeParseException e) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error("invalid_date_format"));
  }

  /**
   * 유니크 제약 경합 등 무결성 위반 — 동시 요청(예: 훈련 플랜 최초 저장 더블 서밋)으로 발생하며
   * 유니크 인덱스가 1행을 보장하므로 재시도(=update 경로)로 해결된다. 클라 상황이라 409(에러로그 제외).
   */
  @ExceptionHandler(DataIntegrityViolationException.class)
  public ResponseEntity<ApiError> handleDataIntegrity(DataIntegrityViolationException e) {
    return ResponseEntity.status(HttpStatus.CONFLICT).body(error("conflict"));
  }

  /**
   * API가 아닌 경로(루트 /, favicon 등) — 브라우저·도구의 부수 요청. 404만 반환하고 ERROR 로그는 남기지 않는다.
   */
  @ExceptionHandler(NoResourceFoundException.class)
  public ResponseEntity<ApiError> handleNoResource(NoResourceFoundException e) {
    return ResponseEntity.status(HttpStatus.NOT_FOUND).body(error("not_found"));
  }

  // ── Spring MVC가 요청을 컨트롤러에 넘기기 전에 거절한 클라이언트 오류(4xx) ──────────────
  // 처리하지 않으면 아래 catch-all로 떨어져 500 + error_log(내부 결함)로 잘못 기록된다.

  /** multipart 한도(spring.servlet.multipart) 초과. 프론트 업로드 코어가 413을 upload_too_large로 본다. */
  @ExceptionHandler(MaxUploadSizeExceededException.class)
  public ResponseEntity<ApiError> handleUploadTooLarge(MaxUploadSizeExceededException e) {
    return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(error("upload_too_large"));
  }

  /** 깨진 multipart 본문(경계 누락 등). */
  @ExceptionHandler(MultipartException.class)
  public ResponseEntity<ApiError> handleMultipart(MultipartException e) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error("malformed_request"));
  }

  /** 필수 쿼리 파라미터·multipart 파트 누락. */
  @ExceptionHandler({
      MissingServletRequestParameterException.class,
      MissingServletRequestPartException.class
  })
  public ResponseEntity<ApiError> handleMissingParameter(Exception e) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error("missing_parameter"));
  }

  /** 경로·쿼리 값의 형식 오류(숫자 자리에 문자 등). */
  @ExceptionHandler(MethodArgumentTypeMismatchException.class)
  public ResponseEntity<ApiError> handleTypeMismatch(MethodArgumentTypeMismatchException e) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error("invalid_parameter"));
  }

  @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
  public ResponseEntity<ApiError> handleMethodNotSupported(HttpRequestMethodNotSupportedException e) {
    return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).body(error("method_not_allowed"));
  }

  @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
  public ResponseEntity<ApiError> handleMediaTypeNotSupported(HttpMediaTypeNotSupportedException e) {
    return ResponseEntity.status(HttpStatus.UNSUPPORTED_MEDIA_TYPE)
        .body(error("unsupported_media_type"));
  }

  @ExceptionHandler(Exception.class)
  public ResponseEntity<ApiError> handleUnexpected(Exception e, HttpServletRequest request) {
    String requestId = RequestIdFilter.current();
    log.error("Unhandled exception [req:{}]", requestId, e);
    errorLogService.recordBackend(
        e.toString(),
        ErrorLogService.stackTraceOf(e),
        request.getMethod() + " " + request.getRequestURI(),
        requestId);
    return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
        .body(new ApiError("internal_error", requestId));
  }

  private static ApiError error(String code) {
    return new ApiError(code, RequestIdFilter.current());
  }
}
