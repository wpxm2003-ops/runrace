package com.runrace.backend.returnrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.goal.repository.WeeklyGoalRepository;
import com.runrace.backend.goal.service.WeeklyGoalService;
import com.runrace.backend.support.PostgresJpaTestContext;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.simple.JdbcClient;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class PersonalRunningDataPostgresTest {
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
