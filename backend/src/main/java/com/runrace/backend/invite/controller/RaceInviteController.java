package com.runrace.backend.invite.controller;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.invite.service.RaceInviteService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/me")
@RequiredArgsConstructor
public class RaceInviteController {
  private final RaceInviteService raceInviteService;

  /**
   * 대결 초대 보고 — 초대 링크(?inv=)로 들어온 사람이 로그인하면 클라이언트가 한 번 부른다.
   * 인증 필수. 자기 초대·중복·가입 24시간 밖 계정이면 저장하지 않고 recorded=false를 돌려준다
   * (오류 아님 — 클라이언트는 어느 쪽이든 보관한 초대를 지운다).
   */
  @PostMapping("/invite")
  public RecordResponse record(AuthPrincipal principal, @RequestBody(required = false) RecordRequest body) {
    if (body == null) return new RecordResponse(false);
    return new RecordResponse(
        raceInviteService.record(principal.userId(), body.inviterId(), body.challengeId()));
  }

  /** 내가 데려온 친구 수(마이 페이지). */
  @GetMapping("/invites")
  public SummaryResponse summary(AuthPrincipal principal) {
    return new SummaryResponse(raceInviteService.invitedCount(principal.userId()));
  }

  /**
   * @param inviterId 링크를 보낸 사람(users.id)
   * @param challengeId 초대 링크의 레이스. 없으면 null
   */
  public record RecordRequest(String inviterId, Long challengeId) {}

  public record RecordResponse(boolean recorded) {}

  public record SummaryResponse(long invitedCount) {}
}
