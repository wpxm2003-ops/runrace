package com.runrace.backend.push.service;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.push.domain.DeviceToken;
import com.runrace.backend.push.repository.DeviceTokenRepository;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.OffsetDateTime;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;

/**
 * 디바이스(FCM) 토큰 등록/갱신/해제. DB 유니크 키는 (user_id, platform)으로
 * 플랫폼당 1개의 토큰만 유지한다. 토큰이 갱신되면 기존 행을 덮어쓴다.
 *
 * <p>FCM 토큰은 계정이 아니라 기기(앱 설치)에 붙는다. 한 기기에서 계정을 바꿔 로그인하면 같은
 * 토큰이 두 계정에 남아 이전 계정의 알림이 새 사용자에게 가므로, 등록 시 다른 계정의 같은 토큰을
 * 지우고 로그아웃 때는 {@link #unregister}로 내 행을 지운다.
 */
@Service
@RequiredArgsConstructor
public class DeviceTokenService {
  private final AppUserRepository appUserRepository;
  private final DeviceTokenRepository deviceTokenRepository;

  public void upsert(UUID userId, String platform, String fcmToken) {
    OffsetDateTime now = OffsetDateTime.now();
    requireToken(fcmToken);

    // 이 기기를 이전에 쓰던 다른 계정의 행 — 지금 사용자에게 그 계정 알림이 가지 않게 지운다.
    deviceTokenRepository.deleteByFcmTokenAndOtherUser(fcmToken, userId);

    var existing = deviceTokenRepository.findByUserIdAndPlatform(userId, platform);
    if (existing.isPresent()) {
      // 기존 행 — 토큰이 같으면 시각만 갱신(멱등), 달라졌으면 새 토큰으로 덮어쓴다.
      DeviceToken t = existing.get();
      t.updateToken(fcmToken, now);
      deviceTokenRepository.save(t);
      appUserRepository.initializePushPreference(userId);
      return;
    }

    try {
      deviceTokenRepository.saveAndFlush(
          DeviceToken.builder()
              .user(appUserRepository.getReferenceById(userId))
              .platform(platform)
              .fcmToken(fcmToken)
              .updatedAt(now)
              .build());
    } catch (DataIntegrityViolationException e) {
      // 동시 등록 레이스 — 다른 요청이 먼저 삽입한 경우. 재조회 후 업데이트.
      DeviceToken t = deviceTokenRepository.findByUserIdAndPlatform(userId, platform)
          .orElseThrow(() -> e);
      t.updateToken(fcmToken, now);
      deviceTokenRepository.save(t);
    }

    appUserRepository.initializePushPreference(userId);
  }

  /**
   * 로그아웃한 기기의 토큰을 이 사용자에게서 뗀다. 없는 토큰이어도 성공으로 본다(멱등).
   * 첫 토큰 등록 때 켠 push_enabled는 건드리지 않는다 — 사용자 설정이라 다른 기기·재로그인에 이어진다.
   */
  public void unregister(UUID userId, String fcmToken) {
    requireToken(fcmToken);
    deviceTokenRepository.deleteByUserAndFcmToken(userId, fcmToken);
  }

  private static void requireToken(String fcmToken) {
    if (fcmToken == null || fcmToken.isBlank()) {
      throw ApiException.badRequest("invalid_device_token");
    }
  }
}
