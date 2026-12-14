package com.runrace.backend.returnrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.goal.repository.WeeklyGoalRepository;
import com.runrace.backend.activity.repository.RetentionMetricsRepository;
import com.runrace.backend.goal.service.WeeklyGoalService;
import com.runrace.backend.support.PostgresJpaTestContext;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.UUID;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.simple.JdbcClient;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class PersonalRunningDataPostgresTest {
  @Test
  void workoutStartDaysDriveBothSidesOfTheMidnightCohort() {
    var db = PostgresJpaTestContext.shared();
    var personal = new PersonalRunRepository(JdbcClient.create(db.jdbc()));
    var retention = new RetentionMetricsRepository(new NamedParameterJdbcTemplate(db.jdbc()));
    var now = OffsetDateTime.parse("2024-10-28T12:00:00Z");
    for (var fixture : List.of(
        List.of("Asia/Seoul", "2024-10-07T23:55:00+09:00", "2024-10-08T00:05:00+09:00",
            "2024-10-08T08:00:00+09:00", "2024-10-07", "1"),
        List.of("Asia/Kolkata", "2024-10-20T23:45:00+05:30", "2024-10-21T00:01:00+05:30",
            "2024-10-28T08:00:00+05:30", "2024-10-14", "0"))) {
      UUID user = UUID.randomUUID();
      insertUser(db, user);
      db.jdbc().update("update users set time_zone = ? where id = ?", fixture.get(0), user);
      var start = OffsetDateTime.parse(fixture.get(1));
      var second = OffsetDateTime.parse(fixture.get(3));
      addRun(db, user, start, OffsetDateTime.parse(fixture.get(2)), "[]");
      addRun(db, user, second, now.minusMinutes(1), "[]");
      long expected = Long.parseLong(fixture.get(5));
      LocalDate today = now.atZoneSameInstant(java.time.ZoneId.of(fixture.get(0))).toLocalDate();
      var challenge = PersonalRunning.challenge(personal.runs(user, today, now), null, today);
      assertEquals(challenge, personal.history(user, today, now).challenge(today));
      assertEquals(expected == 1 ? PersonalRunning.Phase.COMPLETE : PersonalRunning.Phase.EXPIRED,
          challenge.phase());
      var cohorts = retention.gpsReturnCohorts(now.minusMonths(2), start.toLocalDate(),
          start.toLocalDate(), now, start.toLocalDate(), List.of());
      assertEquals(1, cohorts.size());
      assertEquals(LocalDate.parse(fixture.get(4)), cohorts.getFirst().weekStart());
      assertEquals(1, cohorts.getFirst().eligible());
      assertEquals(expected, cohorts.getFirst().ranAgain());
    }
  }

  @Test
  void delayedBadgeReceiptSurvivesConcurrentRetryAndAcknowledgeKeepsGrowth() throws Exception {
    var db = PostgresJpaTestContext.shared();
    var repository = new PersonalRunRepository(JdbcClient.create(db.jdbc()));
    var now = OffsetDateTime.parse("2025-01-19T20:00:00Z");
    UUID user = UUID.randomUUID();
    UUID other = UUID.randomUUID();
    insertUser(db, user);
    insertUser(db, other);
    var service = new PersonalRunService(repository,
        db.bean(com.runrace.backend.user.repository.AppUserRepository.class),
        org.mockito.Mockito.mock(com.runrace.backend.push.repository.DeviceTokenRepository.class),
        org.mockito.Mockito.mock(com.runrace.backend.push.service.PushGateway.class),
        new WeeklyGoalService(db.bean(WeeklyGoalRepository.class)),
        new PersonalRunTime() { @Override public OffsetDateTime now() { return now; } });
    var first = OffsetDateTime.parse("2025-01-10T23:55:00+09:00");
    addRun(db, user, first, first.plusMinutes(10), "[]");
    addRun(db, user, first.plusDays(7).minusHours(3), now.minusMinutes(4), "[]");
    long second = db.jdbc().queryForObject("select max(id) from workout_session where user_id = ?", Long.class, user);
    var badge = PersonalRunning.Badge.TWO_IN_SEVEN;
    assertTrue(service.get(user, PersonalRunService.View.RECORDS).badges().contains(badge));
    assertTrue(db.inTx(tx -> service.claim(other, second, true)).isEmpty());
    try (var pool = Executors.newFixedThreadPool(2)) {
      Callable<List<PersonalRunning.Badge>> receive = () -> db.inTx(tx -> service.claim(user, second, true));
      for (var response : pool.invokeAll(List.of(receive, receive))) assertEquals(List.of(badge), response.get());
    }
    db.inTxVoid(tx -> service.acknowledgeBadges(user, second));
    assertEquals(List.of(), db.inTx(tx -> service.claim(user, second, true)));
    assertTrue(service.get(user, PersonalRunService.View.RECORDS).badges().contains(badge));
    db.jdbc().update("delete from workout_session where id = ?", second);
    assertFalse(service.get(user, PersonalRunService.View.RECORDS).badges().contains(badge));
    addRun(db, user, first.plusDays(7).minusHours(3), now.minusMinutes(3), "[]");
    long replacement = db.jdbc().queryForObject("select max(id) from workout_session where user_id = ?", Long.class, user);
    assertEquals(List.of(), db.inTx(tx -> service.claim(user, replacement, true)));
  }

  @Test
  void ghostSkipsMalformedStationaryAndDisconnectedRoutes() {
    var db = PostgresJpaTestContext.shared();
    var personal = new PersonalRunRepository(JdbcClient.create(db.jdbc()));
    UUID user = UUID.randomUUID();
    insertUser(db, user);
    var now = OffsetDateTime.parse("2024-11-01T12:00:00Z");
    var start = now.minusDays(4);
    addRun(db, user, start, start.plusMinutes(5), "[{\"lat\":37,\"lng\":127},{\"lat\":37.0005,\"lng\":127}]");
    long expected = db.jdbc().queryForObject("select id from workout_session where user_id = ?", Long.class, user);
    for (String invalid : List.of("[{},{}]",
        "[{\"lat\":37,\"lng\":127,\"t\":0},{\"lat\":37,\"lng\":127,\"t\":20000}]",
        "[{\"lat\":37,\"lng\":127},{\"lat\":37.01,\"lng\":127}]")) {
      start = start.plusDays(1);
      addRun(db, user, start, start.plusMinutes(5), invalid);
    }
    assertEquals(expected, personal.ghost(user, now));
    db.jdbc().update("delete from workout_session where id = ?", expected);
    assertNull(personal.ghost(user, now));
  }

  private static void addRun(PostgresJpaTestContext db, UUID user, OffsetDateTime start, OffsetDateTime saved, String path) {
    db.jdbc().update("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, created_at,
          duration_sec, distance_m, calories, path_json, workout_type)
        values (?, ?, ?, ?, ?, 240, 800, 10, ?::jsonb, 'GPS')
        """, user, start, start.toLocalDateTime(), start.plusMinutes(4), saved, path);
  }
  @Test
  void honorsHistoricalTargetsAcrossWeeksAndRecomputesWhenWorkoutIsDeleted() {
    var db = PostgresJpaTestContext.shared();
    var jdbc = db.jdbc();
    UUID user = UUID.randomUUID();
    insertUser(db, user);
    var goals = db.bean(WeeklyGoalRepository.class);
    var service = new WeeklyGoalService(goals);
    LocalDate december14 = LocalDate.parse("2026-12-14");
    db.inTxVoid(tx -> {
      goals.recordTarget(user, december14.minusWeeks(2), "RUNS", 1);
      goals.recordTarget(user, december14.minusWeeks(1), "DISTANCE", 1_000);
    });
    addRun(db, user, december14.minusWeeks(2).plusDays(1), 500);
    addRun(db, user, december14.minusWeeks(1).plusDays(1), 1_500);
    assertEquals(new WeeklyGoalService.GoalStreak(2, 2), service.goalStreak(user, december14));
    assertEquals(new WeeklyGoalService.GoalStreak(0, 2), service.goalStreak(user, december14.plusWeeks(1)));
    jdbc.update("delete from workout_session where user_id = ? and distance_m = 500", user);
    assertEquals(new WeeklyGoalService.GoalStreak(1, 1), service.goalStreak(user, december14));
  }

  @Test
  void withdrawalAndOptOutAreEnforcedEvenForOlderWriters() {
    var db = PostgresJpaTestContext.shared();
    var jdbc = db.jdbc();
    UUID user = UUID.randomUUID();
    insertUser(db, user);
    var repo = new PersonalRunRepository(JdbcClient.create(jdbc));
    LocalDate day = LocalDate.parse("2026-12-14");
    repo.restart(user, day);
    repo.claimBadge(user, PersonalRunning.Badge.FIRST_RUN);
    repo.savePlan(user, new PersonalRunRepository.Plan(UUID.randomUUID(),
        OffsetDateTime.parse("2026-12-15T09:00:00+09:00"), day.plusDays(1), LocalTime.of(9, 0),
        "Asia/Seoul", true, null, false));
    jdbc.update("update users set push_enabled = false where id = ?", user);
    jdbc.update("update users set push_enabled = true where id = ?", user);
    assertFalse(repo.plan(user).reminderRequested());
    jdbc.update("update users set withdrawn_at = now() where id = ?", user);
    assertNull(repo.plan(user));
    assertNull(repo.restartedOn(user));
    assertEquals(0, jdbc.queryForObject(
        "select count(*) from personal_run_badge_view where user_id = ?", Integer.class, user));
  }

  @Test
  void reminderHoldingConsentLockDoesNotBlockTheWorkoutForeignKey() {
    var db = PostgresJpaTestContext.shared();
    UUID user = UUID.randomUUID();
    insertUser(db, user);
    var repo = new PersonalRunRepository(JdbcClient.create(db.jdbc()));
    db.inTxVoid(tx -> {
      assertTrue(repo.lockActiveUser(user));
      assertEquals(1, db.updateElsewhere("""
          with limits as materialized (select set_config('lock_timeout', '1s', true))
          insert into workout_session (user_id, started_at, started_at_local, ended_at, created_at,
            duration_sec, distance_m, calories, path_json, workout_type)
          select ?, now() - interval '4 minutes', localtimestamp - interval '4 minutes',
            now(), now(), 240, 800, 10, '[]'::jsonb, 'GPS' from limits
          """, user));
    });
  }

  private static void insertUser(PostgresJpaTestContext db, UUID user) {
    db.jdbc().update("insert into users (id, firebase_uid, row_version, push_enabled) values (?, ?, 0, true)",
        user, "running-fixture-" + user);
  }

  private static void addRun(PostgresJpaTestContext db, UUID user, LocalDate date, int distance) {
    OffsetDateTime start = OffsetDateTime.parse(date + "T05:00:00Z");
    db.jdbc().update("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, created_at,
          duration_sec, distance_m, calories, path_json, workout_type)
        values (?, ?, ?, ?, ?, 240, ?, 10, '[]'::jsonb, 'GPS')
        """, user, start, date.atTime(14, 0), start.plusMinutes(4), start.plusMinutes(5), distance);
  }
}
