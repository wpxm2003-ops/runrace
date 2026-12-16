package com.runrace.backend.user.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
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
import org.springframework.data.domain.PageRequest;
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

  // ── 같은 이메일 활성 계정(다른 방식 계정 안내용) ──────────────────────

  private List<UUID> activeIds(String email) {
    return repository.findActiveByEmailOldestFirst(email, PageRequest.ofSize(20)).stream()
        .map(AppUser::getId).toList();
  }

  /** 같은 이메일 행이 여럿이어도 활성 계정만 가입 순으로 준다. */
  @Test
  void sameEmailAccountsAreActiveOnlyOldestFirst() {
    // 탈퇴 계정은 실제로는 이메일이 지워지지만, 남아 있어도 안내 대상이 되면 안 된다.
    insertUser("dup@x.com", T0, T0.plusDays(1));
    UUID oldestActive = insertUser("dup@x.com", T0.plusHours(1), null);
    UUID newer = insertUser("dup@x.com", T0.plusHours(2), null);
    insertUser("other@x.com", T0.minusDays(1), null);

    assertEquals(List.of(oldestActive, newer), activeIds("dup@x.com"));
    jdbc.update("update users set withdrawn_at = ? where email = 'dup@x.com'", T0.plusDays(2));
    assertTrue(activeIds("dup@x.com").isEmpty());
  }

  /** 가입 시각이 같으면 id 순 — 호출마다 순서가 바뀌지 않는다. */
  @Test
  void tieOnCreatedAtIsBrokenById() {
    insertUser("tie@x.com", T0, null);
    insertUser("tie@x.com", T0, null);
    // uuid 정렬 기준은 DB(바이트 순)라 자바 UUID.compareTo와 다를 수 있다 — DB가 고른 값과 비교한다.
    List<UUID> expected = jdbc.queryForList(
        "select id from users where email = 'tie@x.com' order by id", UUID.class);

    for (int i = 0; i < 3; i++) {
      assertEquals(expected, activeIds("tie@x.com"));
    }
  }

  /** 비교는 대소문자 그대로다(조회·인덱스 모두 lower 없이 email = ?). */
  @Test
  void matchIsExactCase() {
    insertUser("runner@x.com", T0, null);

    assertTrue(activeIds("Runner@x.com").isEmpty());
    assertEquals(1, activeIds("runner@x.com").size());
  }

  /** V81 인덱스가 있고, 같은 이메일 조회 형태(email = ? and withdrawn_at is null)에 실제로 쓰인다. */
  @Test
  void emailIndexIsUsableForTheSameEmailLookup() {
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

  // ── 푸시 수신자 정보(수신 선호·언어·거리 단위 한 번에) ────────────────────

  @Test
  void pushRecipientReadsPreferenceAndLanguageInOneRow() {
    UUID on = insertUser(null, T0, null);
    UUID off = insertUser(null, T0, null);
    jdbc.update("update users set push_enabled = true, lang_cd = 'ja', distance_unit = 'mi' where id = ?", on);
    jdbc.update("update users set push_enabled = false, lang_cd = 'en' where id = ?", off);

    assertEquals(new AppUserRepositoryCustom.PushRecipient(true, "ja", "mi"),
        repository.findPushRecipient(on).orElseThrow());
    // 앱이 단위를 아직 알려 주지 않은 계정은 null(렌더 시 km).
    assertEquals(new AppUserRepositoryCustom.PushRecipient(false, "en", null),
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

  @Test
  void firstGpsCandidateAndFirstWorkoutUseTheSameThreshold() {
    UUID user = insertUser(null, T0, null);
    var workouts = db.bean(WorkoutSessionRepository.class);
    insertWorkout(user, "GPS", 0, 19);
    insertWorkout(user, "GPS", 299, 90);
    insertWorkout(user, "GPS", 355, 0);
    insertWorkout(user, "INDOOR", 1200, 480);
    assertTrue(workouts.findFirstQualifyingGpsId(user).isEmpty());
    assertTrue(repository.findInactiveSignups(T0.minusDays(1)).stream().anyMatch(row -> user.equals(row.getUserId())));

    long first = insertWorkout(user, "GPS", 300, 100);
    insertWorkout(user, "GPS", 355, 111);
    assertEquals(first, workouts.findFirstQualifyingGpsId(user).orElseThrow());
    assertFalse(repository.findInactiveSignups(T0.minusDays(1)).stream().anyMatch(row -> user.equals(row.getUserId())));
  }

  private long insertWorkout(UUID user, String type, int distanceM, int durationSec) {
    return jdbc.queryForObject("""
        insert into workout_session
          (user_id, workout_type, started_at, started_at_local, ended_at, duration_sec, distance_m, calories, path_json)
        values (?, ?, now(), now(), now(), ?, ?, 0, '[]')
        returning id
        """, Long.class, user, type, durationSec, distanceM);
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
