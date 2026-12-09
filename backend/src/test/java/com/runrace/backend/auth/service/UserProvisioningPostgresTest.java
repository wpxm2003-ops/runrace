package com.runrace.backend.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.auth.repository.WithdrawnAuthUidRepository;
import com.runrace.backend.auth.service.UserProvisioningService.LoginIdentity;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

/**
 * 로그인 프로비저닝을 실제 PostgreSQL에서 — 같은 이메일 행이 여럿인 상태에서도 다른 방식 계정
 * 안내(409)가 기존 행을 건드리지 않고, "새 계정" 플래그·탈퇴 uid 차단이 실제 쿼리로 동작하는지 본다.
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class UserProvisioningPostgresTest {
  private static final OffsetDateTime T0 = OffsetDateTime.parse("2026-11-01T00:00:00Z");

  private static PostgresJpaTestContext db;
  private static UserProvisioningService service;
  private static WithdrawnAuthUidRepository withdrawn;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    AppUserRepository repository = db.bean(AppUserRepository.class);
    withdrawn = new WithdrawnAuthUidRepository(new NamedParameterJdbcTemplate(db.jdbc()));
    service = new UserProvisioningService(repository, new UserInsertTx(repository), withdrawn);
  }

  @BeforeEach
  void clean() {
    db.truncate("users", "withdrawn_auth_uid");
    jdbc = db.jdbc();
  }

  private static LoginIdentity login(String uid, String email, String provider, boolean verified, boolean createNew) {
    return new LoginIdentity(uid, email, "러너", provider, verified, Instant.now(), createNew);
  }

  /** 인증된 이메일로 다른 방식 로그인 — 합치지 않고 409, 기존 행(중복 이메일 포함)은 그대로. */
  @Test
  void verifiedLoginWithOtherProviderAccountIsAConflictNotAMerge() {
    UUID google = insertUser("google-uid", "dup@x.com", "google.com", T0);
    UUID kakao = insertUser("kakao:1", "dup@x.com", "kakao", T0.plusDays(1));

    AccountExistsOtherProviderException ex = assertThrows(AccountExistsOtherProviderException.class,
        () -> db.inTx(s -> service.upsert(login("apple-uid", "dup@x.com", "apple.com", true, false), "ko")));

    assertEquals(List.of("google", "kakao"), ex.providers());
    assertEquals("google-uid", uidOf(google));
    assertEquals("kakao:1", uidOf(kakao));
    assertEquals(2, count());
  }

  /** "새 계정으로 시작" — 같은 이메일 행이 하나 더 생긴다(유니크 제약 없음). */
  @Test
  void createNewAccountFlagAddsASecondRowWithTheSameEmail() {
    UUID google = insertUser("google-uid", "dup@x.com", "google.com", T0);

    AppUser created = db.inTx(s ->
        service.upsert(login("kakao:2", "dup@x.com", "kakao", true, true), "ko"));

    assertNotEquals(google, created.getId());
    assertEquals(2, jdbc.queryForObject(
        "select count(*) from users where email = 'dup@x.com'", Integer.class));
  }

  /** 미인증 이메일 — 안내 없이 새 계정, 이메일은 저장하지 않는다. */
  @Test
  void unverifiedLoginCreatesAnAccountWithoutEmail() {
    insertUser("google-uid", "dup@x.com", "google.com", T0);

    AppUser created = db.inTx(s ->
        service.upsert(login("kakao:3", "dup@x.com", "kakao", false, false), "ko"));

    assertNull(jdbc.queryForObject("select email from users where id = ?", String.class, created.getId()));
  }

  /** 탈퇴 직후 남은 세션(탈퇴 전 인증)은 거부, 탈퇴 뒤 새 로그인은 가입. */
  @Test
  void withdrawnUidBlocksOnlySessionsAuthenticatedBeforeWithdrawal() {
    OffsetDateTime withdrawnAt = OffsetDateTime.parse("2026-12-09T00:00:00Z");
    db.inTxVoid(s -> withdrawn.record("google-uid", withdrawnAt));

    LoginIdentity leftover = new LoginIdentity(
        "google-uid", "a@x.com", "러너", "google.com", true, withdrawnAt.toInstant().minusSeconds(60), false);
    ApiException ex = assertThrows(ApiException.class, () -> db.inTx(s -> service.upsert(leftover, "ko")));
    assertEquals("account_withdrawn", ex.code());
    assertEquals(0, count());

    LoginIdentity fresh = new LoginIdentity(
        "google-uid", "a@x.com", "러너", "google.com", true, withdrawnAt.toInstant().plusSeconds(60), false);
    db.inTx(s -> service.upsert(fresh, "ko"));
    assertEquals(1, count());
  }

  /** 보존 기간 정리 — 기준보다 오래된 기록만 지운다. 재탈퇴는 시각만 갱신한다. */
  @Test
  void withdrawnUidRecordsUpsertAndPurge() {
    db.inTxVoid(s -> {
      withdrawn.record("old", OffsetDateTime.parse("2026-10-01T00:00:00Z"));
      withdrawn.record("new", OffsetDateTime.parse("2026-12-01T00:00:00Z"));
      withdrawn.record("new", OffsetDateTime.parse("2026-12-05T00:00:00Z"));
    });

    assertEquals(1, withdrawn.deleteOlderThan(OffsetDateTime.parse("2026-11-01T00:00:00Z"), 100));
    assertTrue(withdrawn.findWithdrawnAt("old").isEmpty());
    assertEquals(OffsetDateTime.parse("2026-12-05T00:00:00Z").toInstant(),
        withdrawn.findWithdrawnAt("new").orElseThrow().toInstant());
  }

  /** 기존 uid만 갱신하는 경로 — 없으면 아무 행도 만들지 않는다(Firebase 신규 가입 전 재검증용). */
  @Test
  void updateIfPresentNeverInserts() {
    insertUser("google-uid", "a@x.com", "google.com", T0);

    assertTrue(db.inTx(s -> service.updateIfPresent(login("unknown-uid", "a@x.com", "google.com", true, false)))
        .isEmpty());
    assertEquals("b@x.com", db.inTx(s ->
        service.updateIfPresent(login("google-uid", "b@x.com", "google.com", true, false))).orElseThrow().getEmail());
    assertEquals(1, count());
  }

  private UUID insertUser(String uid, String email, String provider, OffsetDateTime createdAt) {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        insert into users (id, firebase_uid, email, provider, nickname, created_at, row_version)
        values (?, ?, ?, ?, ?, ?, 0)
        """, id, uid, email, provider, "닉" + uid.hashCode(), createdAt);
    return id;
  }

  private String uidOf(UUID id) {
    return jdbc.queryForObject("select firebase_uid from users where id = ?", String.class, id);
  }

  private int count() {
    return jdbc.queryForObject("select count(*) from users", Integer.class);
  }
}
