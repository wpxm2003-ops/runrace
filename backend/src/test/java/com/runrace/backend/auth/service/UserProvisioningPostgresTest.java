package com.runrace.backend.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * 로그인 프로비저닝을 실제 PostgreSQL에서 — 같은 이메일 행이 여럿인 상태(미검증 이메일 가입)에서도
 * 병합 로그인이 IncorrectResultSizeDataAccessException 없이 끝나는지 본다.
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class UserProvisioningPostgresTest {
  private static final OffsetDateTime T0 = OffsetDateTime.parse("2026-11-01T00:00:00Z");

  private static PostgresJpaTestContext db;
  private static AppUserRepository repository;
  private static UserProvisioningService service;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    repository = db.bean(AppUserRepository.class);
    service = new UserProvisioningService(repository, new UserInsertTx(repository));
  }

  @BeforeEach
  void clean() {
    db.truncate("users");
    jdbc = db.jdbc();
  }

  /** 검증된 이메일로 새 provider 로그인 — 중복 행 중 가장 먼저 가입한 계정에 붙는다. */
  @Test
  void verifiedLoginMergesIntoOldestOfDuplicateEmails() {
    UUID google = insertUser("google-uid", "dup@x.com", T0);
    UUID kakaoUnverified = insertUser("kakao:1", "dup@x.com", T0.plusDays(1));

    AppUser merged = db.inTx(s ->
        service.upsert("apple-uid", "dup@x.com", "러너", "apple.com", true, "ko"));

    assertEquals(google, merged.getId());
    assertEquals("apple-uid", uidOf(google));
    assertEquals("kakao:1", uidOf(kakaoUnverified));
    assertEquals(2, count());
  }

  /** 미검증 이메일은 병합하지 않고 새 계정 — 이렇게 같은 이메일 행이 생긴다(유니크 제약 없음). */
  @Test
  void unverifiedLoginCreatesASecondRowWithTheSameEmail() {
    UUID google = insertUser("google-uid", "dup@x.com", T0);

    AppUser created = db.inTx(s ->
        service.upsert("kakao:2", "dup@x.com", "카카오", "kakao", false, "ko"));

    assertNotEquals(google, created.getId());
    assertEquals(2, jdbc.queryForObject(
        "select count(*) from users where email = 'dup@x.com'", Integer.class));
  }

  /** 기존 uid만 갱신하는 경로 — 없으면 아무 행도 만들지 않는다(Firebase 신규 가입 전 재검증용). */
  @Test
  void updateIfPresentNeverInserts() {
    insertUser("google-uid", "a@x.com", T0);

    assertTrue(db.inTx(s -> service.updateIfPresent("unknown-uid", "a@x.com", "x", "google.com"))
        .isEmpty());
    assertEquals("b@x.com", db.inTx(s ->
        service.updateIfPresent("google-uid", "b@x.com", null, "google.com")).orElseThrow().getEmail());
    assertEquals(1, count());
  }

  private UUID insertUser(String uid, String email, OffsetDateTime createdAt) {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        insert into users (id, firebase_uid, email, nickname, created_at, row_version)
        values (?, ?, ?, ?, ?, 0)
        """, id, uid, email, "닉" + uid.hashCode(), createdAt);
    return id;
  }

  private String uidOf(UUID id) {
    return jdbc.queryForObject("select firebase_uid from users where id = ?", String.class, id);
  }

  private int count() {
    return jdbc.queryForObject("select count(*) from users", Integer.class);
  }
}
