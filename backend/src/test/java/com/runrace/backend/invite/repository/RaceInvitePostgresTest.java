package com.runrace.backend.invite.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.invite.repository.RaceInviteRepository.Totals;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * 실제 PostgreSQL에 V1~최신 마이그레이션을 올리고 대결 초대 기록을 검증한다.
 *
 * <p>DB가 필요해 기본 {@code ./mvnw test}에서는 건너뛴다. 실행 방법은 SignupSourcePostgresTest와
 * 같다(임시 데이터베이스를 만들고 끝나면 지운다).
 *
 * <pre>
 * RUNRACE_IT_DB_URL=jdbc:postgresql://127.0.0.1:5432/postgres
 * RUNRACE_IT_DB_USER=...  RUNRACE_IT_DB_PASSWORD=...
 * ./mvnw test -Dtest=RaceInvitePostgresTest
 * </pre>
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class RaceInvitePostgresTest {

  /** 2026-12-04 12:00 KST. */
  private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-04T03:00:00Z");
  private static final OffsetDateTime DAY_AGO = NOW.minusHours(24);

  private static String adminUrl;
  private static String dbUser;
  private static String dbPassword;
  private static String dbName;
  private static DriverManagerDataSource dataSource;

  private JdbcTemplate jdbc;
  private RaceInviteRepository repository;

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
    jdbc.execute("truncate table race_invite, challenge_member, challenge, users cascade");
    repository = new RaceInviteRepository(new NamedParameterJdbcTemplate(jdbc));
  }

  @Test
  void recordsNewSignupOnce() {
    UUID inviter = insertUser("초대자", NOW.minusDays(30), null);
    UUID invitee = insertUser("새회원", NOW.minusMinutes(5), null);
    long race = insertChallenge(inviter);

    assertTrue(repository.recordIfFirst(invitee, inviter, race, NOW, DAY_AGO));
    // 같은 사람의 두 번째 보고(다른 초대자 포함)는 남지 않는다.
    UUID other = insertUser("다른초대자", NOW.minusDays(10), null);
    assertFalse(repository.recordIfFirst(invitee, inviter, race, NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(invitee, other, race, NOW, DAY_AGO));

    assertEquals(1L, count("select count(*) from race_invite"));
    assertEquals(inviter, jdbc.queryForObject(
        "select inviter_id from race_invite where invitee_id = ?", UUID.class, invitee));
    assertEquals(1L, repository.countByInviter(inviter));
    assertEquals(0L, repository.countByInviter(other));
  }

  @Test
  void rejectsSelfInviteAtTheDatabase() {
    UUID me = insertUser("나", NOW.minusMinutes(5), null);

    assertFalse(repository.recordIfFirst(me, me, null, NOW, DAY_AGO));
    // 저장소를 거치지 않은 직접 INSERT도 검사 제약이 막는다.
    assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(
        "insert into race_invite (invitee_id, inviter_id) values (?, ?)", me, me));
  }

  @Test
  void skipsExistingMembersWithdrawnAccountsAndUnknownInviters() {
    UUID inviter = insertUser("초대자", NOW.minusDays(30), null);
    UUID oldMember = insertUser("기존회원", NOW.minusDays(3), null);
    UUID withdrawnInvitee = insertUser(null, NOW.minusMinutes(5), NOW.minusMinutes(1));
    UUID withdrawnInviter = insertUser(null, NOW.minusDays(30), NOW.minusDays(1));
    UUID invitee = insertUser("새회원", NOW.minusMinutes(5), null);

    assertFalse(repository.recordIfFirst(oldMember, inviter, null, NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(withdrawnInvitee, inviter, null, NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(invitee, withdrawnInviter, null, NOW, DAY_AGO));
    assertFalse(repository.recordIfFirst(invitee, UUID.randomUUID(), null, NOW, DAY_AGO));

    assertEquals(0L, count("select count(*) from race_invite"));
  }

  /** 레이스가 없거나(지워졌거나) 값이 없어도 초대자는 남긴다. */
  @Test
  void keepsInviterWhenRaceIsMissing() {
    UUID inviter = insertUser("초대자", NOW.minusDays(30), null);
    UUID invitee = insertUser("새회원", NOW.minusMinutes(5), null);

    assertTrue(repository.recordIfFirst(invitee, inviter, 999_999L, NOW, DAY_AGO));

    assertNull(jdbc.queryForObject(
        "select challenge_id from race_invite where invitee_id = ?", Long.class, invitee));
  }

  @Test
  void deleteAllByUserRemovesBothSides() {
    UUID inviter = insertUser("초대자", NOW.minusDays(30), null);
    UUID a = insertUser("가", NOW.minusMinutes(5), null);
    UUID b = insertUser("나", NOW.minusMinutes(5), null);
    repository.recordIfFirst(a, inviter, null, NOW, DAY_AGO);
    repository.recordIfFirst(b, inviter, null, NOW, DAY_AGO);

    assertEquals(1, repository.deleteAllByUser(a));
    assertEquals(1L, repository.countByInviter(inviter));
    assertEquals(1, repository.deleteAllByUser(inviter));
    assertEquals(0L, count("select count(*) from race_invite"));
  }

  @Test
  void totalsCountInvitedInvitersAndJoinedRace() {
    UUID inviter = insertUser("방지훈", NOW.minusDays(30), null); // 운영자도 초대자로는 센다
    UUID joined = insertUser("가", NOW.minusMinutes(5), null);
    UUID notJoined = insertUser("나", NOW.minusMinutes(5), null);
    UUID operatorInvitee = insertUser("노광고", NOW.minusMinutes(5), null);
    long race = insertChallenge(inviter);
    jdbc.update("insert into challenge_member (challenge_id, user_id) values (?, ?)", race, joined);
    repository.recordIfFirst(joined, inviter, race, NOW, DAY_AGO);
    repository.recordIfFirst(notJoined, inviter, race, NOW, DAY_AGO);
    repository.recordIfFirst(operatorInvitee, inviter, race, NOW, DAY_AGO);

    assertEquals(new Totals(2, 1, 1), repository.totals(List.of("노광고", "방지훈", "배하영")));
    assertEquals(new Totals(3, 1, 1), repository.totals(List.of()));
  }

  private UUID insertUser(String displayName, OffsetDateTime createdAt, OffsetDateTime withdrawnAt) {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        insert into users (id, firebase_uid, display_name, created_at, withdrawn_at, row_version)
        values (?, ?, ?, ?, ?, 0)
        """, id, "uid-" + id, displayName, createdAt, withdrawnAt);
    return id;
  }

  private long insertChallenge(UUID creator) {
    Long id = jdbc.queryForObject("""
        insert into challenge (creator_user_id, start_at, end_at, title, goal_km, max_members)
        values (?, ?, ?, '1:1', 5, 2)
        returning id
        """, Long.class, creator, NOW.plusDays(1), NOW.plusDays(2));
    return id == null ? 0 : id;
  }

  private long count(String sql) {
    Long value = jdbc.queryForObject(sql, Long.class);
    return value == null ? 0 : value;
  }
}
