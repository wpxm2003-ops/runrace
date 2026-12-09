package com.runrace.backend.auth.service;

import com.runrace.backend.common.ApiException;
import java.util.List;
import org.springframework.http.HttpStatus;

/**
 * 이 로그인으로 된 계정은 없는데, 같은(인증된) 이메일의 활성 계정이 다른 로그인 방식으로 있을 때.
 * 예전에는 이메일이 같으면 자동으로 합쳤지만, 이제는 합치지 않고 409로 알려 사용자가
 * "원래 방법으로 로그인"과 "새 계정으로 시작" 중에 고르게 한다.
 *
 * <p>응답: {@code {"error":"account_exists_other_provider","providers":["google"],
 * "pendingSignupToken":"..."}} — 보류 토큰은 카카오 경로에만 있다(인가 코드는 한 번만 쓸 수 있어
 * 다시 요청할 때 코드 대신 이 토큰으로 이어간다).
 */
public class AccountExistsOtherProviderException extends ApiException {
  public static final String CODE = "account_exists_other_provider";

  private final List<String> providers;
  private final String pendingSignupToken;

  public AccountExistsOtherProviderException(List<String> providers) {
    this(providers, null);
  }

  private AccountExistsOtherProviderException(List<String> providers, String pendingSignupToken) {
    super(HttpStatus.CONFLICT, CODE);
    this.providers = List.copyOf(providers);
    this.pendingSignupToken = pendingSignupToken;
  }

  /** 기존 로그인 방식 목록(google·kakao 등, 중복 없음). */
  public List<String> providers() {
    return providers;
  }

  /** 카카오 보류 가입 토큰. Firebase 경로는 null. */
  public String pendingSignupToken() {
    return pendingSignupToken;
  }

  public AccountExistsOtherProviderException withPendingSignupToken(String token) {
    return new AccountExistsOtherProviderException(providers, token);
  }
}
