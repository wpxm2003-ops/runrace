package com.runrace.backend.push.repository;

import com.runrace.backend.push.domain.DeviceToken;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface DeviceTokenRepository extends JpaRepository<DeviceToken, UUID> {
  List<DeviceToken> findAllByUserId(UUID userId);

  @Query(value = "select * from device_token where user_id = :userId order by id for update", nativeQuery = true)
  List<DeviceToken> lockForScheduledSend(UUID userId);

  /** 푸시 수신 가능한 단말(디바이스 토큰)이 등록돼 있는지 — 알림 토글 가능 여부 판정용. */
  boolean existsByUserId(UUID userId);

  /** DB 유니크 키(user_id, platform)와 동일한 기준으로 조회 — 멱등 upsert용. */
  Optional<DeviceToken> findByUserIdAndPlatform(UUID userId, String platform);

  /**
   * 같은 FCM 토큰을 가진 다른 사용자 행 삭제. 한 기기에서 계정을 바꿔 로그인하면 토큰은 그대로라,
   * 지우지 않으면 이전 계정 앞으로 온 알림이 지금 그 기기를 쓰는 사람에게 간다.
   *
   * @return 삭제된 행 수
   */
  @Modifying
  @Transactional
  @Query("delete from DeviceToken d where d.fcmToken = :token and d.user.id <> :userId")
  int deleteByFcmTokenAndOtherUser(@Param("token") String token, @Param("userId") UUID userId);

  /** 로그아웃 시 이 사용자의 해당 토큰 행 삭제. @return 삭제된 행 수 */
  @Modifying
  @Transactional
  @Query("delete from DeviceToken d where d.user.id = :userId and d.fcmToken = :token")
  int deleteByUserAndFcmToken(@Param("userId") UUID userId, @Param("token") String token);

  /** 탈퇴 시 모든 디바이스 토큰 삭제(푸시 중단). */
  @Modifying
  @Query("delete from DeviceToken d where d.user.id = :id")
  void deleteAllByUser(@Param("id") UUID id);
}

