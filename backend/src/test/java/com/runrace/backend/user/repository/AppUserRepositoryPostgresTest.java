package com.runrace.backend.user.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.user.domain.AppUser;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * AppUserRepository의 쿼리를 실제 PostgreSQL에서 실행한다(실행 방법은 {@link PostgresJpaTestContext}).
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class AppUserRepositoryPostgresTest {
  private static final OffsetDateTime T0 = OffsetDateTime.parse("2026-11-01T00:00:00Z");

  private static PostgresJpaTestContext db;
  private static AppUserRepository repository;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    repository = db.bean(AppUserRepository.class);
  }

  @BeforeEach
  void clean() {
    db.truncate("users");
    jdbc = db.jdbc();
  }

  // ── 이메일 병합 대상 ─────────────────────────────────────────────

  /** 같은 이메일 행이 여럿이어도(미검증 이메일 가입) 단건 조회가 터지지 않고 가장 먼저 가입한 활성 계정을 고른다. */
  @Test
  void mergeTargetIsTheOldestActiveAccountAmongDuplicates() {
    // 탈퇴 계정은 실제로는 이메일이 지워지지만, 남아 있어도 병합 대상이 되면 안 된다.
    insertUser("dup@x.com", T0, T0.plusDays(1));
    UUID oldestActive = insertUser("dup@x.com", T0.plusHours(1), null);
    insertUser("dup@x.com", T0.plusHours(2), null);
    insertUser("other@x.com", T0.minusDays(1), null);

    assertEquals(oldestActive, repository.findMergeTargetByEmail("dup@x.com").orElseThrow().getId());
    assertEquals(oldestActive, db.inTx(s ->
        repository.findMergeTargetByEmailForUpdate("dup@x.com").orElseThrow().getId()));
    // 탈퇴 계정만 남은 이메일은 병합 대상이 없다.
    jdbc.update("update users set withdrawn_at = ? where email = 'dup@x.com'", T0.plusDays(2));
    assertTrue(repository.findMergeTargetByEmail("dup@x.com").isEmpty());
    assertTrue(db.inTx(s -> repository.findMergeTargetByEmailForUpdate("dup@x.com")).isEmpty());
  }

  /** 가입 시각이 같으면 id 순 — 호출마다 다른 계정을 고르지 않는다. */
  @Test
  void tieOnCreatedAtIsBrokenById() {
    insertUser("tie@x.com", T0, null);
    insertUser("tie@x.com", T0, null);
    // uuid 정렬 기준은 DB(바이트 순)라 자바 UUID.compareTo와 다를 수 있다 — DB가 고른 값과 비교한다.
    UUID expected = jdbc.queryForObject(
        "select id from users where email = 'tie@x.com' order by id limit 1", UUID.class);

    for (int i = 0; i < 3; i++) {
      assertEquals(expected, repository.findMergeTargetByEmail("tie@x.com").orElseThrow().getId());
    }
  }

  /** 비교는 대소문자 그대로다(조회·인덱스 모두 lower 없이 email = ?). */
  @Test
  void matchIsExactCase() {
    insertUser("runner@x.com", T0, null);

    assertTrue(repository.findMergeTargetByEmail("Runner@x.com").isEmpty());
    assertTrue(repository.findMergeTargetByEmail("runner@x.com").isPresent());
  }

  /** 잠금 조회는 고른 한 행만 잠근다(limit 1 + 잠금 절이 PostgreSQL에서 그대로 실행된다). */
  @Test
  void lockingLookupLocksOnlyTheChosenRow() {
    UUID oldest = insertUser("lock@x.com", T0, null);
    UUID newer = insertUser("lock@x.com", T0.plusHours(1), null);

    db.inTxVoid(s -> {
      AppUser target = repository.findMergeTargetByEmailForUpdate("lock@x.com").orElseThrow();
      assertEquals(oldest, target.getId());
      assertTrue(db.isRowLockedElsewhere("users", oldest));
      assertFalse(db.isRowLockedElsewhere("users", newer));
    });
    assertFalse(db.isRowLockedElsewhere("users", oldest));
  }

  /** V81 인덱스가 있고, 병합 조회 형태(email = ? and withdrawn_at is null)에 실제로 쓰인다. */
  @Test
  void emailIndexIsUsableForTheMergeLookup() {
    for (int i = 0; i < 50; i++) insertUser("bulk" + i + "@x.com", T0.plusMinutes(i), null);
    jdbc.execute("analyze users");

    List<String> plan = db.inTx(s -> {
      jdbc.execute("set local enable_seqscan = off");
      return jdbc.queryForList("""
          explain select * from users
          where email = 'bulk7@x.com' and withdrawn_at is null
          order by created_at, id limit 1
          """, String.class);
    });
    assertTrue(String.join("\n", plan).contains("idx_users_email"), String.join("\n", plan));
  }

  // ── 푸시 수신자 정보(수신 선호·언어 한 번에) ────────────────────

  @Test
  void pushRecipientReadsPreferenceAndLanguageInOneRow() {
    UUID on = insertUser(null, T0, null);
    UUID off = insertUser(null, T0, null);
    jdbc.update("update users set push_enabled = true, lang_cd = 'ja' where id = ?", on);
    jdbc.update("update users set push_enabled = false, lang_cd = 'en' where id = ?", off);

    assertEquals(new AppUserRepositoryCustom.PushRecipient(true, "ja"),
        repository.findPushRecipient(on).orElseThrow());
    assertEquals(new AppUserRepositoryCustom.PushRecipient(false, "en"),
        repository.findPushRecipient(off).orElseThrow());
    assertTrue(repository.findPushRecipient(UUID.randomUUID()).isEmpty());
  }

  // ── 알림 일일 한도용 시간대 일괄 조회 ───────────────────────────

  /** in 목록 바인딩·별칭 projection(userId·timeZone)이 실제로 매핑되고, 없는 id는 행이 없다. */
  @Test
  void timeZonesAreReadForTheGivenUsersOnly() {
    UUID seoul = insertUser(null, T0, null); // 컬럼 기본값 Asia/Seoul
    UUID ny = insertUser(null, T0, null);
    UUID notAsked = insertUser(null, T0, null);
    jdbc.update("update users set time_zone = 'America/New_York' where id in (?, ?)", ny, notAsked);

    Map<UUID, String> zones = repository.findTimeZonesByIds(Set.of(seoul, ny, UUID.randomUUID())).stream()
        .collect(Collectors.toMap(
            AppUserRepository.UserTimeZoneRow::getUserId, AppUserRepository.UserTimeZoneRow::getTimeZone));

    assertEquals(Map.of(seoul, "Asia/Seoul", ny, "America/New_York"), zones);
  }

  private UUID insertUser(String email, OffsetDateTime createdAt, OffsetDateTime withdrawnAt) {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        insert into users (id, firebase_uid, email, created_at, withdrawn_at, row_version)
        values (?, ?, ?, ?, ?, 0)
        """, id, "uid-" + id, email, createdAt, withdrawnAt);
    return id;
  }
}
