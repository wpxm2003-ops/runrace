package com.runrace.backend.training.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.training.dto.NsmSessionLogRequest;
import com.runrace.backend.training.service.NsmSessionLogService;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * NSM 세션 로그의 네이티브 {@code insert ... on conflict (workout_id) where workout_id is not null do nothing}과
 * 운동 소유 확인(WorkoutSessionRepository.existsByIdAndUserId)을 실제 PostgreSQL에서 서비스 경로 그대로 실행한다.
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class NsmSessionLogPostgresTest {
  private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-01T21:00:00Z");

  private static PostgresJpaTestContext db;
  private static NsmSessionLogService service;
  private static NsmSessionLogRepository logRepository;
  private static WorkoutSessionRepository workoutSessionRepository;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    logRepository = db.bean(NsmSessionLogRepository.class);
    workoutSessionRepository = db.bean(WorkoutSessionRepository.class);
    service = new NsmSessionLogService(
        logRepository, db.bean(TrainingPlanRepository.class), workoutSessionRepository,
        db.bean(AppUserRepository.class));
  }

  @BeforeEach
  void clean() {
    db.truncate("nsm_session_log", "workout_session", "users");
    jdbc = db.jdbc();
  }

  /** 같은 운동으로 두 번 와도 예외 없이 한 행 — 같은 트랜잭션도 rollback-only가 되지 않는다. */
  @Test
  void duplicateWorkoutLogIsIgnoredWithoutPoisoningTheTransaction() {
    UUID user = insertUser();
    long workout = insertWorkout(user);
    NsmSessionLogRequest req = new NsmSessionLogRequest(workout, 2, "SHORT", 270, 6, 6, true);

    db.inTxVoid(s -> {
      service.log(user, req);
      service.log(user, req); // 저장 재시도
      // 충돌을 흡수한 뒤에도 같은 트랜잭션에서 계속 쓸 수 있어야 한다.
      assertEquals(1L, logRepository.count());
    });
    log(user, new NsmSessionLogRequest(workout, 3, "LONG", 280, 4, 2, false)); // 별도 트랜잭션

    assertEquals(1, count("select count(*) from nsm_session_log where workout_id = ?", workout));
    // 첫 기록이 남는다(덮어쓰지 않음).
    assertEquals("SHORT", jdbc.queryForObject(
        "select session_kind from nsm_session_log where workout_id = ?", String.class, workout));
  }

  /** 미전송(null) 정수는 cast(:x as integer)로 null 그대로 들어간다 — null 바인딩 타입 추론에 기대지 않는다. */
  @Test
  void nullOptionalNumbersAreStoredAsNull() {
    UUID user = insertUser();
    long workout = insertWorkout(user);

    log(user, new NsmSessionLogRequest(workout, 0, "MEDIUM", null, null, null, false));

    var row = jdbc.queryForMap(
        "select target_pace_sec, reps_planned, reps_done, completed, session_day "
            + "from nsm_session_log where workout_id = ?", workout);
    assertNull(row.get("target_pace_sec"));
    assertNull(row.get("reps_planned"));
    assertNull(row.get("reps_done"));
    assertEquals(false, row.get("completed"));
    assertEquals(0, ((Number) row.get("session_day")).intValue());
  }

  @Test
  void delayedWorkoutLogUsesTheWorkoutEndTime() {
    UUID user = insertUser();
    long workout = insertWorkout(user);

    log(user, new NsmSessionLogRequest(workout, 0, "SHORT", 270, 6, 6, true));

    assertTrue(jdbc.queryForObject("""
        select logs.completed_at = workout.ended_at
        from nsm_session_log logs join workout_session workout on logs.workout_id = workout.id
        where workout.id = ?
        """, Boolean.class, workout));
  }

  /** 운동 없이 남기는 기록(workout_id null)은 부분 유니크 인덱스 밖이라 여러 행이 허용된다. */
  @Test
  void logsWithoutWorkoutAreNotDeduplicated() {
    UUID user = insertUser();
    NsmSessionLogRequest req = new NsmSessionLogRequest(null, 1, "SHORT", 270, 6, 6, true);

    log(user, req);
    log(user, req);

    assertEquals(2, count("select count(*) from nsm_session_log where workout_id is null"));
  }

  /** 남의 운동 ID로는 유니크 슬롯을 선점할 수 없다(existsByIdAndUserId). */
  @Test
  void workoutMustBelongToTheUser() {
    UUID owner = insertUser();
    UUID other = insertUser();
    long workout = insertWorkout(owner);

    assertTrue(workoutSessionRepository.existsByIdAndUserId(workout, owner));
    assertFalse(workoutSessionRepository.existsByIdAndUserId(workout, other));
    assertFalse(workoutSessionRepository.existsByIdAndUserId(workout + 999, owner));

    ApiException e = assertThrows(ApiException.class, () ->
        log(other, new NsmSessionLogRequest(workout, 1, "SHORT", 270, 6, 6, true)));
    assertEquals("workout_not_found", e.code());
    assertEquals(0, count("select count(*) from nsm_session_log"));
  }

  /** NsmSessionLogService.log는 @Transactional — 직접 만든 인스턴스라 트랜잭션을 씌워 부른다. */
  private void log(UUID userId, NsmSessionLogRequest req) {
    db.inTxVoid(s -> service.log(userId, req));
  }

  private UUID insertUser() {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into users (id, firebase_uid, created_at, row_version) values (?, ?, ?, 0)",
        id, "uid-" + id, START.minusDays(30));
    return id;
  }

  private long insertWorkout(UUID user) {
    return jdbc.queryForObject("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, duration_sec,
          distance_m, calories, avg_pace_sec_per_km, path_json, workout_type)
        values (?, ?, ?, ?, 3000, 10000, 650, 300, '[]'::jsonb, 'GPS')
        returning id
        """, Long.class, user, START, START.plusHours(9).toLocalDateTime(), START.plusMinutes(50));
  }

  private int count(String sql, Object... args) {
    return jdbc.queryForObject(sql, Integer.class, args);
  }
}
