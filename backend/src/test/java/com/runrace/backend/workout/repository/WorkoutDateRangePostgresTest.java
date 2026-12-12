package com.runrace.backend.workout.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.workout.service.WorkoutQueryService;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class WorkoutDateRangePostgresTest {
  private static PostgresJpaTestContext db;
  private static WorkoutQueryService workouts;

  @BeforeAll
  static void connect() {
    db = PostgresJpaTestContext.shared();
    workouts = new WorkoutQueryService(db.bean(WorkoutSessionRepository.class));
  }

  @BeforeEach
  void clean() {
    db.truncate("workout_session", "users");
  }

  @Test
  void fetchesOnlyTheOwnersStoredLocalDatesAcrossTheYearBoundary() {
    UUID runner = insertUser();
    UUID other = insertUser();
    long before = insertWorkout(runner, "2026-01-01T08:59:59Z", "2025-12-31T23:59:59", "GPS");
    long first = insertWorkout(runner, "2025-12-31T10:00:00Z", "2026-01-01T00:00:00", "GPS");
    long last = insertWorkout(runner, "2026-01-02T08:59:59Z", "2026-01-01T23:59:59", "IMPORTED");
    long after = insertWorkout(runner, "2026-01-01T10:00:00Z", "2026-01-02T00:00:00", "GPS");
    insertWorkout(other, "2026-01-01T10:00:00Z", "2026-01-01T19:00:00", "GPS");

    assertEquals(List.of(last, first), idsInRange(runner, "2026-01-01", "2026-01-02"));
    assertEquals(List.of(after, last, first, before), idsInRange(runner, "2025-12-29", "2026-01-05"));
    assertEquals(List.of(after, last, first), db.inTx(s -> workouts.listForUserInYear(runner, 2026)
        .stream().map(WorkoutSessionRepository.WorkoutListView::getId).toList()));
  }

  @Test
  void rejectsEmptyReversedAndOversizedRanges() {
    UUID runner = insertUser();
    for (String until : List.of("2026-01-01", "2025-12-31", "2026-02-02")) {
      assertEquals("invalid_workout_date_range", assertThrows(ApiException.class,
          () -> idsInRange(runner, "2026-01-01", until)).code());
    }
  }

  private List<Long> idsInRange(UUID user, String from, String to) {
    return db.inTx(s -> workouts.listForUserInDateRange(user, LocalDate.parse(from), LocalDate.parse(to))
        .stream().map(WorkoutSessionRepository.WorkoutListView::getId).toList());
  }

  private UUID insertUser() {
    UUID user = UUID.randomUUID();
    db.jdbc().update("insert into users (id, firebase_uid, created_at, row_version) values (?, ?, now(), 0)",
        user, "query-test-" + user);
    return user;
  }

  private long insertWorkout(UUID user, String startedAt, String startedAtLocal, String type) {
    OffsetDateTime start = OffsetDateTime.parse(startedAt);
    boolean imported = "IMPORTED".equals(type);
    return db.jdbc().queryForObject("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, duration_sec,
          distance_m, calories, path_json, workout_type, external_source, imported_at)
        values (?, ?, ?, ?, 1800, 5000, 250, '[]'::jsonb, ?, ?, ?) returning id
        """, Long.class, user, start, LocalDateTime.parse(startedAtLocal), start.plusMinutes(30), type,
        imported ? "HEALTH_CONNECT" : null, imported ? start.plusDays(1) : null);
  }
}
