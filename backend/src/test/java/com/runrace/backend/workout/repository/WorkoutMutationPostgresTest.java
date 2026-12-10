package com.runrace.backend.workout.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.service.ChallengeProgressService;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.service.WorkoutMutationService;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * 운동 삭제·"가져온 기록으로 바꾸기"를 실제 PostgreSQL에서. personal_best.workout_id는 ON DELETE 없는
 * FK(V33)라, PB를 지우거나 옮기는 쓰기가 운동 삭제보다 먼저 나가야 커밋된다(Hibernate 플러시 순서 확인).
 * 레이스 거리 되돌림(ChallengeProgressService)은 여기서 보지 않는다.
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class WorkoutMutationPostgresTest {
  private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-01T21:00:00Z");

  private static PostgresJpaTestContext db;
  private static WorkoutMutationService service;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    service = new WorkoutMutationService(
        db.bean(WorkoutSessionRepository.class),
        mock(ImageUploadService.class),
        db.bean(PersonalBestRepository.class),
        mock(ChallengeProgressService.class),
        mock(ApplicationEventPublisher.class),
        mock(ActivityHistoryService.class),
        db.bean(AppUserRepository.class));
  }

  @BeforeEach
  void clean() {
    db.truncate("personal_best", "workout_session", "users");
    jdbc = db.jdbc();
  }

  /** 바꾸기 — 기존 운동이 세운 PB는 지우지 않고 대체 기록으로 참조만 옮긴다(페이스·달성 시각 유지). */
  @Test
  void replaceWithRepointsPersonalBestsThenDeletesTheOldWorkout() {
    UUID user = insertUser();
    long old = insertWorkout(user, "GPS", null, null);
    long replacement = insertWorkout(user, "IMPORTED", "com.sec.android.app.shealth", "hc-1");
    insertPersonalBest(user, "5K", 290, old);
    insertPersonalBest(user, "10K", 300, old);
    long untouched = insertWorkout(user, "GPS", null, null);
    insertPersonalBest(user, "HALF", 320, untouched);

    db.inTxVoid(s -> service.replaceWith(new AuthPrincipal(user, "uid"), old, replacement));

    assertEquals(0, count("select count(*) from workout_session where id = ?", old));
    assertEquals(2, count("select count(*) from personal_best where workout_id = ?", replacement));
    assertEquals(290, count(
        "select best_pace_sec from personal_best where distance_key = '5K' and user_id = ?", user));
    assertEquals(1, count("select count(*) from personal_best where workout_id = ?", untouched));
  }

  /** 일반 삭제 — 그 운동의 PB를 먼저 지우고 운동을 지운다(FK 위반 없이 커밋). */
  @Test
  void plainDeleteRemovesPersonalBestsBeforeTheWorkout() {
    UUID user = insertUser();
    long workout = insertWorkout(user, "GPS", null, null);
    insertPersonalBest(user, "5K", 290, workout);

    db.inTxVoid(s -> service.deleteForUser(new AuthPrincipal(user, "uid"), workout));

    assertEquals(0, count("select count(*) from workout_session where id = ?", workout));
    assertEquals(0, count("select count(*) from personal_best where user_id = ?", user));
  }

  @Test
  void memoMutationKeepsTheSameAccountLockAsImportAndWithdrawalUntilCommit() {
    UUID user = insertUser();
    long workout = insertWorkout(user, "GPS", null, null);

    db.inTxVoid(s -> {
      service.updateMemo(new AuthPrincipal(user, "uid"), workout, "memo");
      assertTrue(db.isRowLockedElsewhere("users", user));
    });

    assertEquals("memo", jdbc.queryForObject(
        "select memo from workout_session where id = ?", String.class, workout));
  }

  private UUID insertUser() {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into users (id, firebase_uid, created_at, row_version) values (?, ?, ?, 0)",
        id, "uid-" + id, START.minusDays(30));
    return id;
  }

  private long insertWorkout(UUID user, String type, String app, String externalId) {
    boolean imported = "IMPORTED".equals(type);
    return jdbc.queryForObject("""
        insert into workout_session (
          user_id, started_at, started_at_local, ended_at, duration_sec, distance_m, calories,
          avg_pace_sec_per_km, path_json, workout_type,
          external_source, external_app, external_id, imported_at)
        values (?, ?, ?, ?, 3000, 10000, 650, 300, '[]'::jsonb, ?, ?, ?, ?, ?)
        returning id
        """, Long.class,
        user, START, START.plusHours(9).toLocalDateTime(), START.plusMinutes(50), type,
        imported ? "HEALTH_CONNECT" : null, app, externalId, imported ? START.plusHours(1) : null);
  }

  private void insertPersonalBest(UUID user, String key, int paceSec, long workoutId) {
    jdbc.update("""
        insert into personal_best (user_id, distance_key, best_pace_sec, distance_m, workout_id, achieved_at)
        values (?, ?, ?, 5000, ?, ?)
        """, user, key, paceSec, workoutId, START);
  }

  private int count(String sql, Object... args) {
    return jdbc.queryForObject(sql, Integer.class, args);
  }
}
