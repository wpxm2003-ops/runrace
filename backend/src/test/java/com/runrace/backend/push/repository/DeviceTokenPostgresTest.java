package com.runrace.backend.push.repository;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;

import com.runrace.backend.push.service.DeviceTokenService;
import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * 기기 토큰 등록·해제를 실제 PostgreSQL에서 서비스 경로 그대로(DeviceTokenService는 트랜잭션 없이
 * 리포지토리 호출마다 각자 트랜잭션). 벌크 JPQL delete가 연관(user.id) 조건으로 제대로 번역되는지 본다.
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class DeviceTokenPostgresTest {
  private static final OffsetDateTime T0 = OffsetDateTime.parse("2026-11-01T00:00:00Z");

  private static PostgresJpaTestContext db;
  private static DeviceTokenService service;
  private static DeviceTokenRepository repository;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    repository = db.bean(DeviceTokenRepository.class);
    service = new DeviceTokenService(db.bean(AppUserRepository.class), repository);
  }

  @BeforeEach
  void clean() {
    db.truncate("device_token", "users");
    jdbc = db.jdbc();
  }

  /** 한 기기에서 계정을 바꿔 로그인 — 같은 토큰을 가진 이전 계정 행이 지워진다. */
  @Test
  void registeringATokenRemovesItFromOtherAccounts() {
    UUID previous = insertUser();
    UUID current = insertUser();
    service.upsert(previous, "android", "fcm-1");
    service.upsert(previous, "web", "fcm-web"); // 이전 계정의 다른 기기는 남아야 한다

    service.upsert(current, "android", "fcm-1");

    assertEquals(0, count("select count(*) from device_token where user_id = ? and fcm_token = 'fcm-1'", previous));
    assertEquals(1, count("select count(*) from device_token where user_id = ? and fcm_token = 'fcm-web'", previous));
    assertEquals(1, count("select count(*) from device_token where user_id = ? and fcm_token = 'fcm-1'", current));
    assertEquals(1, repository.deleteByFcmTokenAndOtherUser("fcm-web", current));
    assertEquals(0, repository.deleteByFcmTokenAndOtherUser("fcm-1", current)); // 내 행은 건드리지 않음
  }

  /** 첫 토큰은 푸시 수신을 켜고(버전도 올린다), 재등록·토큰 갱신은 같은 행을 덮는다. */
  @Test
  void firstTokenEnablesPushAndReRegistrationUpdatesInPlace() {
    UUID user = insertUser();
    long versionBefore = count("select row_version from users where id = ?", user);

    service.upsert(user, "ios", "fcm-a");
    service.upsert(user, "ios", "fcm-a");
    service.upsert(user, "ios", "fcm-b");

    assertEquals(Boolean.TRUE, jdbc.queryForObject(
        "select push_enabled from users where id = ?", Boolean.class, user));
    assertEquals(versionBefore + 1, count("select row_version from users where id = ?", user));
    assertEquals(1, count("select count(*) from device_token where user_id = ?", user));
    assertEquals("fcm-b", jdbc.queryForObject(
        "select fcm_token from device_token where user_id = ?", String.class, user));
  }

  @Test
  void recreatingTheLastTokenPreservesExplicitOptOut() {
    UUID user = insertUser();
    service.upsert(user, "android", "fcm-a");
    db.inTxVoid(status -> db.bean(AppUserRepository.class)
        .getRequiredActiveForUpdate(user).changePushEnabled(false));
    service.unregister(user, "fcm-a");

    service.upsert(user, "android", "fcm-a");

    assertEquals(Boolean.FALSE, jdbc.queryForObject(
        "select push_enabled from users where id = ?", Boolean.class, user));
    assertEquals(1, count("select count(*) from device_token where user_id = ?", user));
  }

  @Test
  void explicitOptOutBeforeRegisteringAnyTokenSurvivesFirstRegistration() {
    UUID user = insertUser();
    db.inTxVoid(status -> db.bean(AppUserRepository.class)
        .getRequiredActiveForUpdate(user).changePushEnabled(false));

    service.upsert(user, "android", "fcm-a");

    assertEquals(Boolean.FALSE, jdbc.queryForObject(
        "select push_enabled from users where id = ?", Boolean.class, user));
  }

  /** 로그아웃 해제 — 내 행만 지우고, 없는 토큰이어도 성공(멱등). */
  @Test
  void unregisterDeletesOnlyMyRowAndIsIdempotent() {
    UUID me = insertUser();
    UUID other = insertUser();
    service.upsert(me, "android", "fcm-me");
    service.upsert(other, "android", "fcm-other");

    service.unregister(me, "fcm-me");
    assertDoesNotThrow(() -> service.unregister(me, "fcm-me"));
    assertEquals(0, repository.deleteByUserAndFcmToken(me, "fcm-other"));

    assertEquals(0, count("select count(*) from device_token where user_id = ?", me));
    assertEquals(1, count("select count(*) from device_token where user_id = ?", other));
  }

  private UUID insertUser() {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into users (id, firebase_uid, created_at, row_version) values (?, ?, ?, 0)",
        id, "uid-" + id, T0);
    return id;
  }

  private int count(String sql, Object... args) {
    return jdbc.queryForObject(sql, Integer.class, args);
  }
}
