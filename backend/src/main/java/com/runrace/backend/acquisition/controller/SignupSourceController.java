package com.runrace.backend.acquisition.controller;

import com.runrace.backend.acquisition.domain.SignupSource;
import com.runrace.backend.acquisition.service.SignupSourceService;
import com.runrace.backend.auth.AuthPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/me")
@RequiredArgsConstructor
public class SignupSourceController {
  private final SignupSourceService signupSourceService;

  /**
   * 가입 경로 보고 — 클라이언트가 로그인 직후, 보관해 둔 첫 방문 정보로 한 번 부른다. 인증 필수.
   * 가입 24시간 안의 계정에 처음 한 번만 저장하고, 그 밖이면 저장하지 않고 recorded=false를
   * 돌려준다(오류 아님). 모든 칸이 비어 있으면 직접 유입으로 기록한다.
   */
  @PostMapping("/acquisition")
  public RecordResponse record(AuthPrincipal principal, @RequestBody(required = false) RecordRequest body) {
    RecordRequest req = body == null ? new RecordRequest(null, null, null, null) : body;
    SignupSource value = SignupSource.of(req.source(), req.medium(), req.campaign(), req.referrerDomain());
    return new RecordResponse(signupSourceService.record(principal.userId(), value));
  }

  /**
   * @param source utm_source 또는 앱 내부 링크 출처(예: invite)
   * @param medium utm_medium
   * @param campaign utm_campaign 또는 앱 내부 링크 대상(예: race:123)
   * @param referrerDomain 첫 방문의 바깥 referrer 도메인(전체 주소가 아니라 호스트 이름만)
   */
  public record RecordRequest(String source, String medium, String campaign, String referrerDomain) {}

  public record RecordResponse(boolean recorded) {}
}
