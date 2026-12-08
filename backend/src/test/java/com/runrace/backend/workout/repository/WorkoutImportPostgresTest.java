package com.runrace.backend.workout.repository;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * 실제 PostgreSQL에 V1~최신 마이그레이션을 올리고 V80(가져온 운동 기록)의 제약을 검증한다.
 *
 * <p>DB가 필요해 기본 {@code ./mvnw test}에서는 건너뛴다. 실행 방법은 SignupSourcePostgresTest와
 * 같다(임시 데이터베이스를 만들고 끝나면 지운다).
 *
 * <pre>
 * RUNRACE_IT_DB_URL=jdbc:postgresql://127.0.0.1:5432/postgres
 * RUNRACE_IT_DB_USER=...  RUNRACE_IT_DB_PASSWORD=...
 * ./mvnw test -Dtest=WorkoutImportPostgresTest
 * </pre>
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class WorkoutImportPostgresTest {
  private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-03T21:00:00Z");
  private static final String SHEALTH = "com.sec.android.app.shealth";

  private static String adminUrl;
  private static String dbUser;
  private static String dbPassword;
  private static String dbName;
  private static DriverManagerDataSource dataSource;

  private JdbcTemplate jdbc;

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
  }

  @Test
  void migrationV80AppliedAndExistingRowsKeepDefaults() {
    // 최신 번호를 고정하면 마이그레이션이 하나 늘 때마다 깨진다 — V80이 성공 적용됐는지만 본다.
    assertEquals(Boolean.TRUE, jdbc.queryForObject(
        "select bool_and(success) from flyway_schema_history where version = '80'", Boolean.class));
    UUID user = insertUser();
    long id = insertWorkout(user, "GPS", null, null, null, false);
    assertEquals(0, jdbc.queryForObject(
        "select count(*) from workout_session where id = ? and external_source is not null",
        Integer.class, id));
  }

  @Test
  void importedWorkoutIsUniquePerUserAppAndExternalId() {
    UUID user = insertUser();
    UUID other = insertUser();
    insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", SHEALTH, "hc-1", true);

    // 같은 사용자의 같은 외부 기록은 두 번 들어갈 수 없다(가져오기 멱등의 최후 방어선).
    assertThrows(DataIntegrityViolationException.class,
        () -> insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", SHEALTH, "hc-1", true));
    // 다른 사용자, 다른 앱, 다른 ID는 각각 별개다.
    assertDoesNotThrow(() -> insertWorkout(other, "IMPORTED", "HEALTH_CONNECT", SHEALTH, "hc-1", true));
    assertDoesNotThrow(() -> insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", "com.strava", "hc-1", true));
    assertDoesNotThrow(() -> insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", SHEALTH, "hc-2", true));
  }

  @Test
  void typeAndSourceMustAgree() {
    UUID user = insertUser();
    // IMPORTED인데 출처가 없거나, GPS인데 출처가 있으면 안 된다.
    assertThrows(DataIntegrityViolationException.class,
        () -> insertWorkout(user, "IMPORTED", null, null, null, false));
    assertThrows(DataIntegrityViolationException.class,
        () -> insertWorkout(user, "GPS", "HEALTH_CONNECT", SHEALTH, "hc-1", true));
    // 출처와 가져온 시각은 짝이다.
    assertThrows(DataIntegrityViolationException.class,
        () -> insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", SHEALTH, "hc-1", false));
    // 외부 앱과 외부 ID도 짝이다.
    assertThrows(DataIntegrityViolationException.class,
        () -> insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", SHEALTH, null, true));
    assertThrows(DataIntegrityViolationException.class,
        () -> insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", null, "hc-1", true));
  }

  @Test
  void withdrawalScrubKeepsSourceButDropsExternalKey() {
    UUID user = insertUser();
    long id = insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", SHEALTH, "hc-1", true);

    // WorkoutSession.scrubPersonalData와 같은 갱신 — 제약을 지킨다.
    assertDoesNotThrow(() -> jdbc.update(
        "update workout_session set external_app = null, external_id = null, path_json = '[]' where id = ?",
        id));
    // 익명화 뒤에는 같은 외부 기록을 다시 가져와도(재가입 등) 유니크 인덱스에 걸리지 않는다.
    assertDoesNotThrow(() -> insertWorkout(user, "IMPORTED", "HEALTH_CONNECT", SHEALTH, "hc-1", true));
  }

  @Test
  void overlapCandidateQueryUsesStartedAtRange() {
    UUID user = insertUser();
    insertWorkout(user, "GPS", null, null, null, false);
    // findOverlapCandidates의 SQL 형태 — 하한(startedFrom)·상한(to)·종료 > from
    Integer hits = jdbc.queryForObject("""
        select count(*) from workout_session
        where user_id = ? and started_at >= ? and started_at < ? and ended_at > ?
        """, Integer.class, user,
        START.minusHours(36).minusMinutes(5), START.plusMinutes(55), START.minusMinutes(5));
    assertEquals(1, hits);
    Integer misses = jdbc.queryForObject("""
        select count(*) from workout_session
        where user_id = ? and started_at >= ? and started_at < ? and ended_at > ?
        """, Integer.class, user,
        START.plusHours(1), START.plusHours(3), START.plusHours(2));
    assertEquals(0, misses);
  }

  private UUID insertUser() {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        insert into users (id, firebase_uid, display_name, created_at, row_version)
        values (?, ?, ?, ?, 0)
        """, id, "uid-" + id, "러너", START.minusDays(30));
    return id;
  }

  private long insertWorkout(
      UUID user, String type, String source, String app, String externalId, boolean imported) {
    return jdbc.queryForObject("""
        insert into workout_session (
          user_id, started_at, started_at_local, ended_at, duration_sec, distance_m, calories,
          avg_pace_sec_per_km, path_json, workout_type,
          external_source, external_app, external_id, imported_at)
        values (?, ?, ?, ?, 3000, 10000, 650, 300, '[]'::jsonb, ?, ?, ?, ?, ?)
        returning id
        """, Long.class,
        user, START, START.plusHours(9).toLocalDateTime(), START.plusMinutes(50), type,
        source, app, externalId, imported ? START.plusHours(1) : null);
  }
}
