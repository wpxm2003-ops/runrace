package com.runrace.backend.push.controller;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.push.dto.UpsertDeviceTokenRequest;
import com.runrace.backend.push.service.DeviceTokenService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/me")
@RequiredArgsConstructor
public class DeviceTokenController {
  private final DeviceTokenService deviceTokenService;

  @PostMapping("/device-tokens")
  public ResponseEntity<Void> upsert(
      AuthPrincipal principal, @RequestBody UpsertDeviceTokenRequest body) {
    deviceTokenService.upsert(principal.userId(), body.platform(), body.fcmToken());
    return ResponseEntity.ok().build();
  }

  /**
   * 로그아웃 전에 이 기기 토큰을 내 계정에서 해제한다(멱등 — 없는 토큰도 204).
   * 본문은 등록과 같은 형태이며 fcmToken만 쓴다(platform은 무시).
   */
  @DeleteMapping("/device-tokens")
  public ResponseEntity<Void> unregister(
      AuthPrincipal principal, @RequestBody UpsertDeviceTokenRequest body) {
    deviceTokenService.unregister(principal.userId(), body.fcmToken());
    return ResponseEntity.noContent().build();
  }
}
