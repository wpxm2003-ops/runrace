package com.runrace.backend.firstuse;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.firstuse.FirstUseEvent.Kind;
import com.runrace.backend.firstuse.FirstUseMetrics.Button;
import com.runrace.backend.firstuse.FirstUseMetrics.Rate;
import com.runrace.backend.support.PostgresJpaTestContext;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = "jdbc:postgresql://(127\\.0\\.0\\.1|localhost):[0-9]+/.+")
class FirstUsePostgresTest {
  private static final Instant NOW = instant("2026-12-16T16:00:00Z"); // Dec 17, 01:00 KST
  private static final FirstUseSettings SETTINGS = new FirstUseSettings(
      "2026-12-01T12:00:00Z", "admin-fixture", "test-fixture");

  private PostgresJpaTestContext db;
  private JdbcTemplate jdbc;
  private FirstUseStore store;
  private FirstUseIngestion ingest;
  private FirstUseMetrics metrics;

  @BeforeEach
  void setUp() {
    db = PostgresJpaTestContext.shared();
    jdbc = db.jdbc();
    jdbc.execute("truncate table users restart identity cascade");
    store = new FirstUseStore(new NamedParameterJdbcTemplate(jdbc), SETTINGS);
    ingest = new FirstUseIngestion(store, SETTINGS);
    metrics = new FirstUseMetrics(store, SETTINGS, new FirstUseTime());
  }

  @Test
  void explicitConsentBoundsDeduplicatesAndPurges() {
    var user = user("runner", "Runner", "Asia/Seoul", "2026-12-16T15:10:00Z");
    var home = event(Kind.HOME_VIEW, "2026-12-16T15:09:00Z");
    var old = event(Kind.HOME_VIEW, "2026-12-16T14:38:00Z");
    var earlyGps = event(Kind.GPS_START_TAP, "2026-12-16T15:09:30Z");
    var tap = event(Kind.GPS_START_TAP, "2026-12-16T15:11:00Z");
    var future = event(Kind.INDOOR_VIEW, "2026-12-16T16:00:05Z");
    assertNull(ingest.consent(user));
    record(user, NOW, home, tap);
    assertEquals(0, store.eventCount(user.userId()));

    assertTrue(handoff(user, instant("2026-12-16T15:10:05Z")));
    record(user, NOW, old, earlyGps, home, home, tap, future);
    record(user, NOW, tap);
    assertEquals(2, store.eventCount(user.userId()));

    var extra = java.util.stream.IntStream.range(0, 130)
        .mapToObj(i -> event(Kind.GPS_START_TAP, "2026-12-16T15:11:00Z")).toList();
    for (int i = 0; i < extra.size(); i += 16) {
      record(user, NOW, extra.subList(i, Math.min(i + 16, extra.size())).toArray(FirstUseEvent[]::new));
    }
    assertEquals(120, store.eventCount(user.userId()));

    assertTrue(consent(user, false, NOW));
    record(user, NOW, tap);
    assertFalse(ingest.consent(user));
    assertEquals(0, store.eventCount(user.userId()));
    assertEquals(0, metrics.reportAt(NOW).periods().getFirst().signups());

    assertTrue(consent(user, true, NOW.plusSeconds(20)));
    var fresh = event(Kind.GPS_START_TAP, "2026-12-16T16:00:25Z");
    record(user, NOW.plusSeconds(30), home, tap, fresh);
    assertEquals(1, store.eventCount(user.userId()));
    jdbc.update("update users set withdrawn_at = ? where id = ?", date(NOW), user.userId());
    assertEquals(0, store.eventCount(user.userId()));
    assertEquals(0, jdbc.queryForObject("select count(*) from first_use_consent", Integer.class));
  }

  @Test
  void recentExistingLoginCannotAdoptGuestConsentAfterItsCreation() {
    var existing = user("recent-existing", "Runner", "Asia/Seoul", "2026-12-16T15:59:00Z");
    assertFalse(db.<Boolean>inTx(tx -> ingest.changeConsent(existing, true, NOW.minusSeconds(2), NOW)));
    assertNull(ingest.consent(existing));
    assertTrue(consent(existing, false, NOW));
    assertFalse(db.<Boolean>inTx(tx -> ingest.changeConsent(existing, true, NOW.minusSeconds(80), NOW)));
    assertFalse(ingest.consent(existing));
  }

  @Test
  void reportUsesServerFactsLocalDatesAndMatureWindows() {
    var older = user("older", "Older", "Asia/Seoul", "2026-11-02T01:00:00Z");
    visit(older, "2026-12-02", "2026-12-01T16:00:00Z");
    user("before-pings", "Before", "Asia/Seoul", "2026-11-30T01:00:00Z");
    var mature = user("mature", "Mature", "America/Los_Angeles", "2026-12-08T07:50:00Z");
    var sameDay = user("same-day", "Same", "Asia/Seoul", "2026-12-09T03:00:00Z");
    var pending = user("pending", "Pending", "Asia/Seoul", "2026-12-16T15:30:00Z");
    user("yesterday-kst", "KST", "Asia/Seoul", "2026-12-16T14:59:55Z");
    var admin = user("admin-fixture", "Admin", "Asia/Seoul", "2026-12-16T15:30:00Z");
    var tester = user("test-fixture", "Test", "Asia/Seoul", "2026-12-16T15:30:00Z");
    var named = user("named-exclusion", "노광고", "Asia/Seoul", "2026-12-16T15:30:00Z");
    assertFalse(consent(admin, true, NOW));
    assertFalse(consent(tester, true, NOW));
    assertFalse(consent(named, true, NOW));

    start(mature, "2026-12-08T07:51:00Z");
    save(mature, "GPS", 0, "2026-12-08T07:52:00Z", "2026-12-07T23:50:00");
    visit(mature, "2026-12-08", "2026-12-08T08:02:00Z"); // D1 in Los Angeles, same date as signup in KST
    start(mature, "2026-12-08T08:10:00Z");
    save(mature, "GPS", 300, "2026-12-08T08:20:00Z", "2026-12-08T00:10:00");
    save(mature, "GPS", 700, "2026-12-09T16:20:00Z", "2026-12-09T08:10:00");
    save(sameDay, "IMPORTED", 800, "2026-12-09T03:10:00Z", "2026-12-09T12:09:00");
    save(sameDay, "GPS", 299, "2026-12-09T03:20:00Z", "2026-12-09T12:19:00");
    save(sameDay, "GPS", 300, "2026-12-09T03:30:00Z", "2026-12-09T12:29:00");
    save(sameDay, "GPS", 400, "2026-12-09T03:40:00Z", "2026-12-09T12:39:00");
    save(sameDay, "GPS", 500, "2026-12-17T03:40:00Z", "2026-12-17T12:39:00");
    save(pending, "INDOOR", 120, "2026-12-16T15:35:00Z", "2026-12-17T00:34:00");
    save(pending, "GPS", 0, "2026-12-16T15:40:00Z", "2026-12-17T00:39:00");
    var race = jdbc.queryForObject("""
        insert into challenge (creator_user_id, start_at, end_at, title, goal_km, max_members)
        values (?, ?, ?, 'Fixture Race', 5, 2) returning id
        """, Long.class, sameDay.userId(), date(NOW.minusSeconds(3600)), date(NOW.plusSeconds(3600)));
    jdbc.update("insert into challenge_member (challenge_id, user_id, joined_at) values (?, ?, ?), (?, ?, ?)",
        race, pending.userId(), date(instant("2026-12-16T15:45:00Z")),
        race, sameDay.userId(), date(instant("2026-12-09T03:15:00Z")));

    assertFalse(handoff(sameDay, NOW));
    assertTrue(handoff(pending, instant("2026-12-16T15:30:05Z")));
    var zeroTap = event(Kind.ZERO_SAVE_TAP, "2026-12-16T15:39:55Z");
    record(pending, NOW, event(Kind.HOME_VIEW, "2026-12-16T15:29:00Z"),
        event(Kind.HOME_GPS_TAP, "2026-12-16T15:29:10Z"), zeroTap, zeroTap,
        event(Kind.RESERVATION_SAVED, "2026-12-16T15:46:00Z"));

    var report = metrics.reportAt(NOW);
    var today = report.periods().get(0);
    assertEquals(1, today.signups());
    assertEquals(1, today.stages().get("WORKOUT_SAVED"));
    assertEquals(1, today.stages().get("INDOOR_VALID"));
    assertEquals(1, today.stages().get("RACE_JOINED"));
    assertEquals(1, today.lastObserved().get("RESERVATION_SAVED"));
    assertEquals(new Button(1, 1), today.buttons().get("ZERO_SAVE_TAP"));
    assertEquals(1, today.screenToButton().within20Seconds());
    assertEquals(new Rate(0, 0, 1, 0), today.nextDayVisit());
    assertEquals(new Rate(0, 0, 1, 0), today.zeroRetry24h());

    var month = report.periods().get(2);
    assertEquals(5, month.signups());
    assertEquals(3, month.stages().get("WORKOUT_SAVED"));
    assertEquals(2, month.stages().get("GPS_VALID"));
    assertEquals(1, month.stages().get("RACE_JOINED"));
    assertEquals(new Rate(1, 2, 2, 1), month.nextDayVisit());
    assertEquals(new Rate(1, 3, 2, 0), month.secondGpsInWeek());
    assertEquals(new Rate(1, 1, 1, 0), month.zeroRetry24h());
    assertEquals(new Rate(1, 1, 1, 0), month.zeroToValid24h());

    // Existing start history can coalesce the immediate restart. A tap alone proves
    // only the choice, and an observed running transition can fill the missing history.
    jdbc.update("delete from user_activity_history where actor_user_id = ? and occurred_at > ?",
        mature.userId(), date(instant("2026-12-08T07:52:00Z")));
    assertTrue(consent(mature, true, instant("2026-12-08T07:50:15Z")));
    record(mature, instant("2026-12-08T07:53:00Z"), event(Kind.ZERO_RETRY_TAP, "2026-12-08T07:52:00Z"));
    assertEquals(new Rate(0, 1, 1, 0), metrics.reportAt(NOW).periods().get(2).zeroRetry24h());
    record(mature, instant("2026-12-08T07:53:00Z"), event(Kind.ZERO_RETRY_STARTED, "2026-12-08T07:52:00Z"));
    assertEquals(new Rate(1, 1, 1, 0), metrics.reportAt(NOW).periods().get(2).zeroRetry24h());
  }

  @Test
  void emptyAndDisabledCollectionReportExplicitly() {
    var disabled = new FirstUseSettings("", "", "");
    var empty = new FirstUseMetrics(new FirstUseStore(new NamedParameterJdbcTemplate(jdbc), disabled), disabled, new FirstUseTime())
        .reportAt(NOW);
    assertNull(empty.clientCollectionFrom());
    assertNull(empty.visitFirstObservedAt());
    assertEquals(0, empty.periods().get(2).signups());
    assertEquals(new Rate(0, 0, 0, 0), empty.periods().get(2).nextDayVisit());
  }

  private boolean consent(AuthPrincipal user, boolean granted, Instant at) {
    return db.inTx(tx -> ingest.changeConsent(user, granted, null, at));
  }

  private boolean handoff(AuthPrincipal user, Instant at) {
    return db.inTx(tx -> ingest.changeConsent(user, true, at.minusSeconds(20), at));
  }

  private void record(AuthPrincipal user, Instant at, FirstUseEvent... events) {
    db.inTxVoid(tx -> ingest.ingest(user, List.of(events), at));
  }

  private AuthPrincipal user(String uid, String name, String zone, String joined) {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        insert into users (id, firebase_uid, display_name, time_zone, created_at, row_version)
        values (?, ?, ?, ?, ?, 0)
        """, id, uid, name, zone, date(instant(joined)));
    return new AuthPrincipal(id, uid);
  }

  private void visit(AuthPrincipal user, String day, String at) {
    jdbc.update("insert into user_daily_active (user_id, local_date, platform, created_at) values (?, ?::date, 'web', ?)",
        user.userId(), day, date(instant(at)));
  }

  private void start(AuthPrincipal user, String at) {
    jdbc.update("""
        insert into user_activity_history (actor_user_id, subject_user_id, action_type, target_type, target_id, occurred_at)
        values (?, ?, 'WORKOUT_STARTED', 'WORKOUT_SESSION', '0', ?)
        """, user.userId(), user.userId(), date(instant(at)));
  }

  private void save(AuthPrincipal user, String type, int distance, String at, String local) {
    OffsetDateTime saved = date(instant(at));
    jdbc.update("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, created_at,
          duration_sec, distance_m, calories, path_json, workout_type, external_source, imported_at)
        values (?, ?, ?, ?, ?, 19, ?, 1, '[]'::jsonb, ?, ?, ?)
        """, user.userId(), saved.minusMinutes(1), LocalDateTime.parse(local), saved, saved, distance, type,
        type.equals("IMPORTED") ? "HEALTH_CONNECT" : null, type.equals("IMPORTED") ? saved : null);
  }

  private static FirstUseEvent event(Kind kind, String time) {
    return new FirstUseEvent(UUID.randomUUID(), kind, instant(time));
  }

  private static Instant instant(String date) { return Instant.parse(date); }
  private static OffsetDateTime date(Instant value) { return value.atOffset(ZoneOffset.UTC); }
}
