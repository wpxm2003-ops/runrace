package com.runrace.backend.auth.controller;

import com.runrace.backend.auth.FirebaseAuthFilter;
import com.runrace.backend.auth.dto.KakaoLoginRequest;
import com.runrace.backend.auth.dto.KakaoLoginResponse;
import com.runrace.backend.auth.dto.KakaoPendingSignupRequest;
import com.runrace.backend.auth.service.KakaoAuthService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 카카오 로그인 엔드포인트.
 * Firebase 토큰 없이 호출되므로 {@link FirebaseAuthFilter}에서 인증을 건너뛴다.
 */
@RestController
@RequestMapping("/api/auth/kakao")
@RequiredArgsConstructor
public class KakaoAuthController {
  private final KakaoAuthService kakaoAuthService;

  @PostMapping
  public ResponseEntity<KakaoLoginResponse> login(@RequestBody KakaoLoginRequest body) {
    String customToken = kakaoAuthService.exchangeCodeForCustomToken(
        body.code(), body.redirectUri());
    return ResponseEntity.ok(new KakaoLoginResponse(customToken));
  }

  /** 같은 이메일 안내에서 "새 계정으로 시작" — 보류 가입 토큰(1회용, 10분)으로 새 계정을 만든다. */
  @PostMapping("/new-account")
  public ResponseEntity<KakaoLoginResponse> createNewAccount(
      @RequestBody KakaoPendingSignupRequest body) {
    String customToken = kakaoAuthService.createPendingAccount(body.pendingSignupToken());
    return ResponseEntity.ok(new KakaoLoginResponse(customToken));
  }

  /** 같은 이메일 안내에서 "원래 방법으로 로그인" — 보류 가입을 버린다. */
  @PostMapping("/pending-cancel")
  public ResponseEntity<Void> cancelPending(@RequestBody KakaoPendingSignupRequest body) {
    kakaoAuthService.discardPendingAccount(body.pendingSignupToken());
    return ResponseEntity.noContent().build();
  }
}
