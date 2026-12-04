package com.runrace.backend.acquisition.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.acquisition.domain.SignupSource;
import com.runrace.backend.acquisition.repository.SignupSourceRepository.GroupRow;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * 실제 PostgreSQL에 V1~최신 마이그레이션을 올리고 가입 경로 기록·집계를 검증한다.
 *
 * <p>DB가 필요해 기본 {@code ./mvnw test}에서는 건너뛴다. 실행 방법과 격리 방식은
 * RetentionMetricsPostgresTest와 같다(임시 데이터베이스를 만들고 끝나면 지운다).
 *
 * <pre>
 * RUNRACE_IT_DB_URL=jdbc:postgresql://127.0.0.1:5432/postgres
 * RUNRACE_IT_DB_USER=...  RUNRACE_IT_DB_PASSWORD=...
 * ./mvnw test -Dtest=SignupSourcePostgresTest
 * </pre>
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class SignupSourcePostgresTest {

  /** 2026-12-04 12:00 KST. */
  private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-04T03:00:00Z");
  private static final OffsetDateTime DAY_AGO = NOW.minusHours(24);
  private static final OffsetDateTime WEEK_AGO = NOW.minusDays(7);

  private static String adminUrl;
  private static String dbUser;
  private static String dbPassword;
  private static String dbName;
  private static DriverManagerDataSource dataSource;

  private JdbcTemplate jdbc;
  private SignupSourceRepository repository;

  @BeforeAll
  static void createDatabase() throws Exception {
    adminUrl = System.getenv("RUNRACE_IT_DB_URL");
    dbUser = System.getenv("RUNRACE_IT_DB_USER");
    dbPassword = System.getenv("RUNRACE_IT_DB_PASSWORD");
    dbName = "runrace_it_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    try (Connection c = DriverManager.getConnection(adminUrl, dbUser, dbPassword);
        Statement s = c.createStatement()) {
      s.execute("create database " + dbName);
    }
    dataSource = new DriverManagerDataSource(
        adminUrl.replaceFirst("/[^/?]+(\\?|$)", "/" + dbName + "$1"), dbUser, dbPassword);
    Flyway.configure()
        .dataSource(dataSource)
        .locations("classpath:db/migration")
        .load()
        .migrate();
  }

  @AfterAll
  static void dropDatabase() throws Exception {
    if (dbName == null) return;
    try (Connection c = DriverManager.getConnection(adminUrl, dbUser, dbPassword);
        Statement s = c.createStatement()) {
      s.execute("drop database if exists " + dbName + " with (force)");
    }
  }

  @BeforeEach
  void setUp() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.execute("truncate table workout_session, users cascade");
    repository = new SignupSourceRepository(new NamedParameterJdbcTemplate(jdbc));
  }

  // ── 마이그레이션 ─────────────────────────────────────────────────

  /** 컬럼을 매핑하지 않은 INSERT(엔티티 저장과 같다)는 기능 배포 뒤 가입자로 표시된다. */
  @Test
  void newUsersAreTrackedByDefault() {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into users (id, firebase_uid, created_at, row_version) values (?, ?, ?, 0)",
        id, "uid-" + id, NOW);

    Map<String, Object> row = jdbc.queryForMap(
        "select signup_source_tracked, signup_source, signup_source_recorded_at from users where id = ?", id);
    assertEquals(true, row.get("signup_source_tracked"));
    assertNull(row.get("signup_source"));
    assertNull(row.get("signup_source_recorded_at"));
  }

  // ── 기록 ───────────────────────────────────────────────────────

  @Test
  void recordsOnceAndNeverOverwrites() {
    UUID user = insertUser("u", NOW.minusHours(1), true, null);

    assertTrue(repository.recordIfFirst(
        user, SignupSource.of("Blind", "community", "launch", "teamblind.com"), NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(
        user, SignupSource.of("dcinside", null, null, null), NOW.plusMinutes(1), DAY_AGO));

    Map<String, Object> row = jdbc.queryForMap("select * from users where id = ?", user);
    assertEquals("blind", row.get("signup_source"));
    assertEquals("community", row.get("signup_medium"));
    assertEquals("launch", row.get("signup_campaign"));
    assertEquals("teamblind.com", row.get("signup_referrer_domain"));
    assertEquals(NOW.toInstant(), ((java.sql.Timestamp) row.get("signup_source_recorded_at")).toInstant());
  }

  /** 빈 보고도 기록 시각을 남겨 직접 유입으로 센다(다음 보고로 바뀌지 않는다). */
  @Test
  void emptyReportIsRecordedAsDirect() {
    UUID user = insertUser("u", NOW.minusHours(1), true, null);

    assertTrue(repository.recordIfFirst(user, SignupSource.of(null, null, null, null), NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(user, SignupSource.of("blind", null, null, null), NOW, DAY_AGO));

    assertNull(jdbc.queryForObject("select signup_source from users where id = ?", String.class, user));
  }

  @Test
  void doesNotBackfillOldPreFeatureOrWithdrawnAccounts() {
    UUID old = insertUser("old", NOW.minusHours(25), true, null);
    UUID preFeature = insertUser("pre", NOW.minusHours(1), false, null);
    UUID withdrawn = insertUser("w", NOW.minusHours(1), true, NOW.minusMinutes(5));
    SignupSource value = SignupSource.of("blind", null, null, null);

    assertFalse(repository.recordIfFirst(old, value, NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(preFeature, value, NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(withdrawn, value, NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(UUID.randomUUID(), value, NOW, DAY_AGO));
    assertEquals(0, count("select count(*) from users where signup_source_recorded_at is not null"));
  }

  // ── 집계 ───────────────────────────────────────────────────────

  @Test
  void countsSignupsAndFirstWorkoutWithinSevenDaysPerGroup() {
    // blind: 10일 전 가입, 6일째 달림(판정 끝, 성공)
    UUID a = insertUser("a", NOW.minusDays(10), true, null);
    repository.recordIfFirst(a, SignupSource.of("blind", "community", null, null), NOW.minusDays(10), NOW.minusDays(11));
    insertWorkout(a, NOW.minusDays(10).plusDays(6));
    // blind: 9일 전 가입, 8일째 처음 달림(7일 넘음 → 실패)
    UUID b = insertUser("b", NOW.minusDays(9), true, null);
    repository.recordIfFirst(b, SignupSource.of("blind", "community", null, null), NOW.minusDays(9), NOW.minusDays(10));
    insertWorkout(b, NOW.minusDays(9).plusDays(8));
    // blind: 2일 전 가입, 벌써 달림(판정 중이지만 첫 운동 수에는 든다)
    UUID c = insertUser("c", NOW.minusDays(2), true, null);
    repository.recordIfFirst(c, SignupSource.of("blind", "community", null, null), NOW.minusDays(2), NOW.minusDays(3));
    insertWorkout(c, NOW.minusDays(1));
    insertWorkout(c, NOW.minusHours(2)); // 두 번 달려도 한 사람
    // 직접 유입: 3일 전 가입, 안 달림
    UUID d = insertUser("d", NOW.minusDays(3), true, null);
    repository.recordIfFirst(d, SignupSource.of(null, null, null, null), NOW.minusDays(3), NOW.minusDays(4));
    // 보고 없음 + 탈퇴(익명화로 이름 null): 포함
    insertUser(null, NOW.minusDays(8), true, NOW.minusDays(1));
    // 기능 이전 가입자: 빠짐
    insertUser("pre", NOW.minusDays(20), false, null);
    // 운영자: 빠짐
    UUID op = insertUser("노광고", NOW.minusDays(1), true, null);
    repository.recordIfFirst(op, SignupSource.of("blind", "community", null, null), NOW.minusDays(1), NOW.minusDays(2));

    List<GroupRow> rows = repository.countByGroup(WEEK_AGO, List.of("노광고")).stream()
        .sorted(Comparator.comparingLong(GroupRow::signups).reversed()
            .thenComparing(GroupRow::reported))
        .toList();

    assertEquals(List.of(
        new GroupRow("blind", "community", null, true, 3, 2, 2, 1),
        new GroupRow(null, null, null, false, 1, 1, 0, 0),
        new GroupRow(null, null, null, true, 1, 0, 0, 0)), rows);
  }

  /** 가입 전 운동과 Health Connect에서 가져온 운동은 "가입 7일 안 첫 운동"으로 세지 않는다. */
  @Test
  void firstWorkoutIgnoresWorkoutsBeforeSignupAndImportedWorkouts() {
    // 가입 전에 뛴 운동만 있음(과거 기록 가져오기 등) → 첫 운동 아님
    UUID before = insertUser("before", NOW.minusDays(10), true, null);
    repository.recordIfFirst(before, SignupSource.of("geeknews", null, null, null), NOW.minusDays(10), NOW.minusDays(11));
    insertWorkout(before, NOW.minusDays(12));
    // 가입 후 7일 안이지만 가져온 운동뿐 → 첫 운동 아님
    UUID imported = insertUser("imported", NOW.minusDays(10), true, null);
    repository.recordIfFirst(imported, SignupSource.of("geeknews", null, null, null), NOW.minusDays(10), NOW.minusDays(11));
    insertWorkout(imported, NOW.minusDays(9), "IMPORTED");
    // 가입 후 7일 안에 직접 기록한 실내런 → 첫 운동
    UUID indoor = insertUser("indoor", NOW.minusDays(10), true, null);
    repository.recordIfFirst(indoor, SignupSource.of("geeknews", null, null, null), NOW.minusDays(10), NOW.minusDays(11));
    insertWorkout(indoor, NOW.minusDays(9), "INDOOR");

    List<GroupRow> rows = repository.countByGroup(WEEK_AGO, List.of());

    assertEquals(List.of(new GroupRow("geeknews", null, null, true, 3, 3, 1, 1)), rows);
  }

  private UUID insertUser(
      String displayName, OffsetDateTime createdAt, boolean tracked, OffsetDateTime withdrawnAt) {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        insert into users
          (id, firebase_uid, display_name, created_at, signup_source_tracked, withdrawn_at, row_version)
        values (?, ?, ?, ?, ?, ?, 0)
        """, id, "uid-" + id, displayName, createdAt, tracked, withdrawnAt);
    return id;
  }

  private void insertWorkout(UUID userId, OffsetDateTime startedAt) {
    insertWorkout(userId, startedAt, "GPS");
  }

  private void insertWorkout(UUID userId, OffsetDateTime startedAt, String workoutType) {
    jdbc.update("""
        insert into workout_session
          (user_id, started_at, ended_at, started_at_local, duration_sec, distance_m, calories, path_json,
           workout_type, external_source, external_app, external_id, imported_at)
        values (?, ?, ?, ?, 1800, 5000, 300, '[]'::jsonb, ?, ?, ?, ?, ?)
        """, userId, startedAt, startedAt.plusMinutes(30), startedAt.toLocalDateTime(), workoutType,
        "IMPORTED".equals(workoutType) ? "HEALTH_CONNECT" : null,
        "IMPORTED".equals(workoutType) ? "com.sec.android.app.shealth" : null,
        "IMPORTED".equals(workoutType) ? UUID.randomUUID().toString() : null,
        "IMPORTED".equals(workoutType) ? startedAt : null);
  }

  private long count(String sql) {
    Long value = jdbc.queryForObject(sql, Long.class);
    return value == null ? 0 : value;
  }
}
