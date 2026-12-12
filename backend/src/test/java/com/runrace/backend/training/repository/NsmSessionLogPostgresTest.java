package com.runrace.backend.training.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.service.ChallengeProgressService;
import com.runrace.backend.challenge.service.IndoorApprovalService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.goal.domain.WeekWindow;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.shoe.service.ShoeService;
import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.training.dto.NsmSessionLogRequest;
import com.runrace.backend.training.service.NsmSessionLogService;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.dto.ImportWorkoutsRequest;
import com.runrace.backend.workout.repository.PersonalBestRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import com.runrace.backend.workout.service.WorkoutImportService;
import com.runrace.backend.workout.service.WorkoutMutationService;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.JdbcTemplate;

/** NSM 로그, 삭제, 가져오기와 집계의 트랜잭션 동작을 실제 PostgreSQL로 검증한다. */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class NsmSessionLogPostgresTest {
  private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-01T21:00:00Z");

  private static PostgresJpaTestContext db;
  private static NsmSessionLogService service;
  private static NsmSessionLogRepository logRepository;
  private static WorkoutSessionRepository workoutSessionRepository;
  private static AppUserRepository users;
  private static WorkoutMutationService mutation;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    logRepository = db.bean(NsmSessionLogRepository.class);
    workoutSessionRepository = db.bean(WorkoutSessionRepository.class);
    users = db.bean(AppUserRepository.class);
    service = new NsmSessionLogService(
        logRepository, db.bean(TrainingPlanRepository.class), workoutSessionRepository, users);
    mutation = new WorkoutMutationService(
        workoutSessionRepository, mock(ImageUploadService.class),
        db.bean(PersonalBestRepository.class), mock(ChallengeProgressService.class),
        mock(ApplicationEventPublisher.class), mock(ActivityHistoryService.class), users);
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
      assertTrue(db.isRowLockedElsewhere("users", user));
      service.log(user, req); // 저장 재시도
      assertEquals(1L, logRepository.count());
    });
    log(user, new NsmSessionLogRequest(workout, 3, "LONG", 280, 3, 2, false));

    assertEquals(1, count("select count(*) from nsm_session_log where workout_id = ?", workout));
    // 첫 기록이 남는다(덮어쓰지 않음).
    assertEquals("SHORT", jdbc.queryForObject(
        "select session_kind from nsm_session_log where workout_id = ?", String.class, workout));
  }

  /** 이전 클라이언트가 생략한 값은 미완주 기록에서 계속 보존한다. */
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

  @Test
  void rejectsNewLogsWithoutWorkout() {
    UUID user = insertUser();
    NsmSessionLogRequest req = new NsmSessionLogRequest(null, 1, "SHORT", 270, 6, 6, true);

    assertEquals("invalid_workout_id", assertThrows(ApiException.class, () -> log(user, req)).code());

    assertEquals(0, count("select count(*) from nsm_session_log"));
  }

  /** 남의 운동 ID로는 유니크 슬롯을 선점할 수 없다. */
  @Test
  void workoutMustBelongToTheUser() {
    UUID owner = insertUser();
    UUID other = insertUser();
    long workout = insertWorkout(owner);

    ApiException e = assertThrows(ApiException.class, () ->
        log(other, new NsmSessionLogRequest(workout, 1, "SHORT", 270, 6, 6, true)));
    assertEquals("workout_not_found", e.code());
    assertEquals(0, count("select count(*) from nsm_session_log"));
  }

  @Test
  void deletionKeepsAcceptedLogsIdempotentAndRefusesUnloggedWorkouts() {
    UUID user = insertUser();
    long logged = insertWorkout(user);
    long unlogged = insertWorkout(user);
    log(user, completed(logged));

    db.inTxVoid(s -> {
      mutation.deleteForUser(new AuthPrincipal(user, "uid"), logged);
      mutation.deleteForUser(new AuthPrincipal(user, "uid"), unlogged);
      assertTrue(db.isRowLockedElsewhere("users", user));
    });

    log(user, completed(logged));
    assertEquals("workout_not_found", assertThrows(ApiException.class,
        () -> log(user, completed(unlogged))).code());
    assertEquals("workout_not_found", assertThrows(ApiException.class,
        () -> log(insertUser(), completed(logged))).code());
    assertEquals(1, count("select count(*) from nsm_session_log where workout_id = ?", logged));
  }

  @Test
  void replacementChainResolvesTheOriginalIdUsingOriginalDurationAndEndTime() {
    UUID user = insertUser();
    OffsetDateTime end = OffsetDateTime.now().minusDays(1).withNano(0);
    long original = insertWorkout(user, end, 1080);
    long first = replace(user, original, end, "fixture-first");
    long latest = replace(user, first, end, "fixture-second");

    assertEquals(0, count("select count(*) from workout_session where id in (?, ?)", original, first));
    assertEquals(1, count("""
        select count(*) from workout_nsm_replacement
        where original_workout_id = ? and replacement_workout_id = ?
        """, original, latest));
    assertEquals("workout_not_found", assertThrows(ApiException.class,
        () -> log(insertUser(), completed(original))).code());
    assertEquals("workout_not_found", assertThrows(ApiException.class,
        () -> log(user, completed(latest))).code());

    log(user, completed(original));
    log(user, completed(original));
    assertEquals(1, count("""
        select count(*) from nsm_session_log where workout_id = ? and completed_at = ?
        """, original, end));
  }

  @Test
  void deletingTheReplacementBeforeTheFirstLogRemovesTheAlias() {
    UUID user = insertUser();
    OffsetDateTime end = OffsetDateTime.now().minusDays(1).withNano(0);
    long original = insertWorkout(user, end, 1080);
    long replacement = replace(user, original, end, "fixture-delete");

    db.inTxVoid(s -> mutation.deleteForUser(new AuthPrincipal(user, "uid"), replacement));

    assertEquals("workout_not_found", assertThrows(ApiException.class,
        () -> log(user, completed(original))).code());
    assertEquals(0, count("select count(*) from workout_nsm_replacement"));
  }

  @Test
  void weeklyProgressIncludesOnlyTheCurrentLocalWeekByWorkoutEnd() {
    UUID user = insertUser();
    ZoneId zone = ZoneId.of("America/Los_Angeles");
    jdbc.update("update users set time_zone = ? where id = ?", zone.getId(), user);
    WeekWindow week = WeekWindow.containing(LocalDate.now(zone));
    OffsetDateTime from = week.from().atZone(zone).toOffsetDateTime();
    OffsetDateTime to = week.to().atZone(zone).toOffsetDateTime();
    log(user, completed(insertWorkout(user, from.minusSeconds(1), 1080)));
    log(user, completed(insertWorkout(user, from, 1080)));
    log(user, completed(insertWorkout(user, to.minusSeconds(1), 1080)));
    log(user, completed(insertWorkout(user, to, 1080)));
    long partial = insertWorkout(user, from.plusHours(1), 179);
    assertEquals("insufficient_workout_duration", assertThrows(ApiException.class, () ->
        log(user, new NsmSessionLogRequest(partial, 0, "SHORT", 270, 6, 1, false))).code());
    log(user, new NsmSessionLogRequest(partial, 0, "SHORT", 270, 6, 0, false));

    assertEquals(2, service.weeklyProgress(user).completed());
  }

  private long replace(UUID user, long original, OffsetDateTime originalEnd, String externalId) {
    ShoeService shoes = mock(ShoeService.class);
    when(shoes.startImportAttribution(user)).thenReturn(mock(ShoeService.ImportShoeAttribution.class));
    WorkoutImportService imports = new WorkoutImportService(
        workoutSessionRepository, users, mock(IndoorApprovalService.class),
        shoes, mutation, mock(ActivityHistoryService.class));
    var item = new ImportWorkoutsRequest.Item(externalId, "com.example.synthetic",
        originalEnd.minusSeconds(1080).toString(), null, originalEnd.plusSeconds(30).toString(),
        1000, 3000, 220, List.of(original));
    return db.inTx(s -> imports.importWorkouts(
        new AuthPrincipal(user, "uid"), new ImportWorkoutsRequest(List.of(item))))
        .response().imported().getFirst().recordId();
  }

  private static NsmSessionLogRequest completed(long workout) {
    return new NsmSessionLogRequest(workout, 0, "SHORT", 270, 6, 6, true);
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
    return insertWorkout(user, START.plusMinutes(50), 3000);
  }

  private long insertWorkout(UUID user, OffsetDateTime end, int duration) {
    OffsetDateTime start = end.minusSeconds(duration);
    return jdbc.queryForObject("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, duration_sec,
          distance_m, calories, avg_pace_sec_per_km, path_json, workout_type)
        values (?, ?, ?, ?, ?, 3000, 220, 360, '[]'::jsonb, 'GPS')
        returning id
        """, Long.class, user, start, start.plusHours(9).toLocalDateTime(), end, duration);
  }

  private int count(String sql, Object... args) {
    return jdbc.queryForObject(sql, Integer.class, args);
  }
}
