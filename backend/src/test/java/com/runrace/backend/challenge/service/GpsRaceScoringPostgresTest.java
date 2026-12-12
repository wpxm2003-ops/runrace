package com.runrace.backend.challenge.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengePrizeRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.challenge.repository.ChallengeWorkoutRepository;
import com.runrace.backend.challenge.repository.IndoorRunApprovalRepository;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.crew.service.CrewMatchService;
import com.runrace.backend.event.ChallengeEvents.MilestoneReachedEvent;
import com.runrace.backend.event.ChallengeEvents.RankOvertakeEvent;
import com.runrace.backend.event.WorkoutEvents.WorkoutSavedEvent;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.shoe.service.ShoeService;
import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.dto.ImportWorkoutsRequest;
import com.runrace.backend.workout.repository.PersonalBestRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import com.runrace.backend.workout.service.WorkoutMutationService;
import com.runrace.backend.workout.service.WorkoutService;
import com.runrace.backend.workout.service.IndoorRunVoteService;
import com.runrace.backend.workout.service.WorkoutImportService;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.ObjectMapper;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class GpsRaceScoringPostgresTest {
  private static PostgresJpaTestContext db;
  private static ChallengeRepository challenges;
  private static ChallengeWorkoutRepository links;

  private WorkoutService workouts;
  private WorkoutMutationService mutations;
  private WorkoutImportService imports;
  private IndoorRunVoteService voting;
  private ChallengeLifecycleService lifecycle;
  private ApplicationEventPublisher events;
  private ShoeService shoes;
  private JdbcTemplate jdbc;
  private OffsetDateTime now;
  private UUID runner;
  private UUID opponent;

  @BeforeAll
  static void startDatabase() {
    db = PostgresJpaTestContext.shared();
    challenges = db.bean(ChallengeRepository.class);
    links = db.bean(ChallengeWorkoutRepository.class);
  }

  @BeforeEach
  void prepare() {
    db.truncate("users", "challenge", "workout_session");
    jdbc = db.jdbc();
    now = OffsetDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.SECONDS);
    runner = insertUser("runner");
    opponent = insertUser("opponent");
    events = mock(ApplicationEventPublisher.class);
    shoes = mock(ShoeService.class);
    var members = db.bean(ChallengeMemberRepository.class);
    var prizes = db.bean(ChallengePrizeRepository.class);
    var finalization = new RaceFinalizationService(
        challenges, members, links, events, new PrizeDrawingService(prizes));
    lifecycle = new ChallengeLifecycleService(challenges, members, prizes, events, finalization);
    var progress = new ChallengeProgressService(challenges, members, links, events, lifecycle, finalization);
    var sessions = db.bean(WorkoutSessionRepository.class);
    var users = db.bean(AppUserRepository.class);
    var uploads = mock(ImageUploadService.class);
    var history = mock(ActivityHistoryService.class);
    var votes = db.bean(IndoorRunApprovalRepository.class);
    var approvals = new IndoorApprovalService(members, challenges, links, votes, progress, events);
    workouts = new WorkoutService(
        sessions, users, progress, mock(CrewMatchService.class), approvals,
        uploads, shoes, events, new ObjectMapper(), history);
    mutations = new WorkoutMutationService(
        sessions, uploads, db.bean(PersonalBestRepository.class), progress, events, history, users);
    imports = new WorkoutImportService(sessions, users, approvals, shoes, mutations, history);
    voting = new IndoorRunVoteService(links, votes, approvals);
  }

  @Test
  void aRunEndingAtTheSharedBoundaryScoresOnlyInTheFirstRace() {
    OffsetDateTime deadline = now.minusMinutes(2);
    long first = insertRace(now.minusHours(2), deadline, now.minusDays(1));
    long next = insertRace(deadline, now.plusHours(1), now.minusDays(1));
    var saved = save(UUID.randomUUID(), deadline.minusMinutes(1), deadline);

    assertEquals(BigDecimal.valueOf(100, 3), distance(first));
    assertEquals(BigDecimal.valueOf(0, 3), distance(next));
    assertEquals(List.of(first), linkedRaces(saved.session().getId()));
    assertEquals(1, db.inTx(status -> links.findApprovedNonImportedWorkoutListItems(first)).size());
    assertTrue(db.inTx(status -> links.findApprovedNonImportedWorkoutListItems(next)).isEmpty());
    verify(events).publishEvent(new WorkoutSavedEvent(runner, "runner", 100, List.of(first)));
  }

  @Test
  void startJoinLegacyAndStaleRaceBoundariesAreEnforced() {
    OffsetDateTime start = now.minusHours(2);
    OffsetDateTime runStart = start.minusMinutes(1);
    OffsetDateTime runEnd = start.plusSeconds(1);
    long active = insertRace(start, now.plusHours(1), runStart);
    long lateJoin = insertRace(start, now.plusHours(1), runStart.plusSeconds(1));
    long legacy = insertRace(start, now.plusHours(1), null);
    long startsAtFinish = insertRace(runEnd, now.plusHours(1), now.minusDays(1));
    long cutoffBeforeFinish = insertRace(start, runEnd.minusSeconds(1), now.minusDays(1));
    long staleUnfinalized = insertRace(start, now.minusMinutes(11), now.minusDays(1));
    long scheduled = insertRace(now.plusMinutes(1), now.plusHours(1), now.minusDays(1));
    var saved = save(UUID.randomUUID(), runStart, runEnd);

    assertEquals(List.of(active, legacy), linkedRaces(saved.session().getId()));
    for (long race : List.of(lateJoin, startsAtFinish, cutoffBeforeFinish, staleUnfinalized, scheduled)) {
      assertEquals(BigDecimal.valueOf(0, 3), distance(race));
    }

    var futureClockSkew = save(UUID.randomUUID(), now.minusSeconds(20), now.plusMinutes(11));
    assertTrue(linkedRaces(futureClockSkew.session().getId()).isEmpty());
    var boundedSkew = save(UUID.randomUUID(), now.minusSeconds(20), now.plusMinutes(2));
    assertFalse(linkedRaces(boundedSkew.session().getId()).contains(scheduled));
  }

  @Test
  void aConcurrentRetryScoresAndPublishesExactlyOnce() throws Exception {
    long race = insertRace(now.minusHours(1), now.plusHours(1), now.minusDays(1));
    UUID clientId = UUID.randomUUID();
    var first = CompletableFuture.supplyAsync(() -> save(clientId, now.minusMinutes(1), now));
    var retry = CompletableFuture.supplyAsync(() -> save(clientId, now.minusMinutes(1), now));
    var saved = first.get(10, TimeUnit.SECONDS);
    var repeated = retry.get(10, TimeUnit.SECONDS);

    assertEquals(saved.session().getId(), repeated.session().getId());
    assertTrue(saved.deduplicated() ^ repeated.deduplicated());
    assertEquals(BigDecimal.valueOf(100, 3), distance(race));
    assertEquals(List.of(race), linkedRaces(saved.session().getId()));
    assertEquals(1, count("select count(*) from workout_session where user_id = ?", runner));
    verify(shoes, times(1)).attributeActiveShoe(eq(runner), any());
    verify(events, times(1)).publishEvent(any(WorkoutSavedEvent.class));
  }

  @Test
  void lateDeletesAndReplacementsReverseOnlyThePendingGpsContribution() {
    long race = insertRace(now.minusHours(2), now.plusHours(1), now.minusDays(1));
    long beforeCutoffWorkout = save(UUID.randomUUID(), now.minusMinutes(4), now.minusMinutes(3))
        .session().getId();
    OffsetDateTime deadline = now.minusMinutes(2);
    jdbc.update("update challenge set end_at = ? where id = ?", deadline, race);
    jdbc.update("update challenge_workout set created_at = ? where workout_session_id = ?",
        deadline.minusSeconds(1), beforeCutoffWorkout);
    jdbc.update("update challenge set goal_km = 0.150 where id = ?", race);
    jdbc.update("update challenge_member set total_km = 0.125 where user_id = ?", opponent);
    var deleted = save(UUID.randomUUID(), deadline.minusSeconds(60), deadline);
    assertEquals(BigDecimal.valueOf(200, 3), distance(race));
    assertEquals(runner, jdbc.queryForObject(
        "select winner_user_id from challenge where id = ?", UUID.class, race));
    verify(events, never()).publishEvent(any(MilestoneReachedEvent.class));
    verify(events, never()).publishEvent(any(RankOvertakeEvent.class));

    db.inTxVoid(status -> mutations.deleteForUser(principal(), deleted.session().getId()));
    assertEquals(BigDecimal.valueOf(100, 3), distance(race));
    assertNull(jdbc.queryForObject("select winner_user_id from challenge where id = ?", UUID.class, race));
    assertTrue(linkedRaces(deleted.session().getId()).isEmpty());

    var replaced = save(UUID.randomUUID(), deadline.minusSeconds(60), deadline);
    long replacementWorkoutId = jdbc.queryForObject("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, duration_sec,
          distance_m, calories, path_json, workout_type, external_source, imported_at)
        values (?, ?, ?, ?, 60, 100, 10, '[]'::jsonb, 'IMPORTED', 'HEALTH_CONNECT', ?) returning id
        """, Long.class, runner, deadline.minusMinutes(1), deadline.minusMinutes(1).toLocalDateTime(),
        deadline, now);
    db.inTxVoid(status -> mutations.replaceWith(principal(), replaced.session().getId(), replacementWorkoutId));
    assertEquals(BigDecimal.valueOf(100, 3), distance(race));
    assertTrue(linkedRaces(replaced.session().getId()).isEmpty());
    assertTrue(linkedRaces(replacementWorkoutId).isEmpty());
    db.inTxVoid(status -> mutations.deleteForUser(principal(), beforeCutoffWorkout));
    assertEquals(BigDecimal.valueOf(100, 3), distance(race));
  }

  @Test
  void finalizationBeatsLateSaveWhileItWaitsForTheRaceLock() throws Exception {
    OffsetDateTime deadline = now.minusMinutes(2);
    long race = insertRace(now.minusHours(2), deadline, now.minusDays(1));
    jdbc.update("update challenge set prize_award_type = 'RANDOM_FINISHER' where id = ?", race);
    jdbc.update("""
        update challenge_member set total_km = 10, finished_at = ? where user_id = ?
        """, deadline.minusMinutes(1), opponent);
    jdbc.update("insert into challenge_prize (challenge_id, rank, name) values (?, 1, 'Prize')", race);

    var waiting = db.inTx(status -> {
      challenges.getRequiredForUpdate(race);
      var task = CompletableFuture.supplyAsync(() -> save(UUID.randomUUID(), deadline.minusMinutes(1), deadline));
      waitForBlockedTransaction();
      lifecycle.processRaceLifecycle(race, now);
      return task;
    });
    var saved = waiting.get(10, TimeUnit.SECONDS);

    assertTrue(linkedRaces(saved.session().getId()).isEmpty());
    assertEquals(BigDecimal.valueOf(0, 3), distance(race));
    assertEquals(opponent, jdbc.queryForObject("select winner_user_id from challenge where id = ?", UUID.class, race));
    assertEquals(opponent, jdbc.queryForObject(
        "select winner_user_id from challenge_prize where challenge_id = ?", UUID.class, race));
    assertEquals(1, count("select final_rank from challenge_member where user_id = ?", opponent));
    assertTrue(jdbc.queryForObject("select is_ended from challenge where id = ?", Boolean.class, race));
  }

  @Test
  void importReplacementAndGpsLockAnOverlappingPendingRaceBeforeTheActiveRace() throws Exception {
    OffsetDateTime deadline = now.minusMinutes(2);
    OffsetDateTime start = deadline.minusMinutes(1);
    long pending = insertRace(now.minusHours(2), deadline, now.minusDays(1));
    long active = insertRace(now.minusHours(1), now.plusHours(1), now.minusDays(1));
    long oldGps = save(UUID.randomUUID(), start, deadline).session().getId();
    assertEquals(List.of(pending, active), linkedRaces(oldGps));
    when(shoes.startImportAttribution(runner)).thenReturn(mock(ShoeService.ImportShoeAttribution.class));
    var request = new ImportWorkoutsRequest(List.of(new ImportWorkoutsRequest.Item(
        "external-run", "com.example.health", start.toString(), null, deadline.toString(),
        60, 100, 10, List.of(oldGps))));

    var waiting = db.inTx(status -> {
      challenges.getRequiredForUpdate(pending);
      var task = CompletableFuture.supplyAsync(() ->
          db.inTx(tx -> imports.importWorkouts(principal(), request)));
      waitForBlockedTransaction();
      assertFalse(db.isRowLockedElsewhere("challenge", active),
          "replacement must wait before locking the later active race");
      save(new AuthPrincipal(opponent, "opponent-" + opponent), UUID.randomUUID(), start, deadline);
      return task;
    });
    var imported = waiting.get(10, TimeUnit.SECONDS);

    assertEquals(1, imported.response().imported().size());
    assertEquals(List.of(active), linkedRaces(imported.latestImported().getId()));
    assertEquals(BigDecimal.valueOf(0, 3), distance(pending));
    assertEquals(BigDecimal.valueOf(0, 3), distance(active));
    assertEquals(1, count("select count(*) from challenge_workout where workout_session_id = ? "
        + "and approval_status = 'PENDING'", imported.latestImported().getId()));
  }

  @Test
  void finalizationClosesPendingApprovalWithoutWaitingOnTheBlockedVote() throws Exception {
    long race = insertRace(now.minusHours(2), now.plusHours(1), now.minusDays(1));
    long indoorId = db.inTx(status -> workouts.createIndoor(
        principal(), 100, 60, now.minusMinutes(5).toString(), null, null, UUID.randomUUID()))
        .session().getId();
    long link = jdbc.queryForObject(
        "select id from challenge_workout where workout_session_id = ?", Long.class, indoorId);
    jdbc.update("update challenge set end_at = ? where id = ?", now.minusMinutes(2), race);

    var waiting = db.inTx(status -> {
      challenges.getRequiredForUpdate(race);
      var task = CompletableFuture.supplyAsync(() -> assertThrows(ApiException.class, () ->
          db.inTxVoid(tx -> voting.vote(new AuthPrincipal(opponent, "opponent"), indoorId, true))));
      waitForBlockedTransaction();
      assertFalse(db.isRowLockedElsewhere("challenge_workout", link));
      lifecycle.processRaceLifecycle(race, now);
      return task;
    });

    assertEquals("no_pending_approval", waiting.get(10, TimeUnit.SECONDS).code());
    assertEquals("REJECTED", jdbc.queryForObject(
        "select approval_status from challenge_workout where id = ?", String.class, link));
    assertEquals(BigDecimal.valueOf(0, 3), distance(race));
  }

  private void waitForBlockedTransaction() {
    long limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
    while (System.nanoTime() < limit) {
      if (db.jdbc().queryForObject("""
          select exists(select 1 from pg_stat_activity
            where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0)
          """, Boolean.class)) return;
      // pg_stat_activity is refreshed per transaction only when the snapshot is discarded.
      db.jdbc().execute("select pg_stat_clear_snapshot()");
      try {
        Thread.sleep(10);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw new AssertionError(e);
      }
    }
    throw new AssertionError("GPS save did not wait on the finalizer's race lock");
  }

  private WorkoutService.SavedWorkout save(UUID clientId, OffsetDateTime start, OffsetDateTime end) {
    return save(principal(), clientId, start, end);
  }

  private WorkoutService.SavedWorkout save(
      AuthPrincipal actor, UUID clientId, OffsetDateTime start, OffsetDateTime end) {
    return db.inTx(status -> workouts.create(actor, start, null, end,
        Math.toIntExact(Duration.between(start, end).toSeconds()), 100, 10, null,
        List.of(new WorkoutService.PathPoint(37, 127, 0L), new WorkoutService.PathPoint(37.001, 127, 1L)),
        null, null, clientId));
  }

  private AuthPrincipal principal() {
    return new AuthPrincipal(runner, "runner-" + runner);
  }

  private UUID insertUser(String nickname) {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into users (id, firebase_uid, nickname, row_version) values (?, ?, ?, 0)",
        id, nickname + "-" + id, nickname);
    return id;
  }

  private long insertRace(OffsetDateTime start, OffsetDateTime end, OffsetDateTime joinedAt) {
    long id = jdbc.queryForObject("""
        insert into challenge (creator_user_id, start_at, end_at, title, goal_km, max_members)
        values (?, ?, ?, 'Race', 10, 2) returning id
        """, Long.class, opponent, start, end);
    jdbc.update("insert into challenge_member (challenge_id, user_id, joined_at) values (?, ?, ?), (?, ?, ?)",
        id, runner, joinedAt, id, opponent, now.minusDays(1));
    return id;
  }

  private BigDecimal distance(long raceId) {
    return jdbc.queryForObject("select total_km from challenge_member where challenge_id = ? and user_id = ?",
        BigDecimal.class, raceId, runner);
  }

  private List<Long> linkedRaces(long workoutId) {
    return jdbc.queryForList(
        "select challenge_id from challenge_workout where workout_session_id = ? order by challenge_id",
        Long.class, workoutId);
  }

  private int count(String query, Object... args) {
    return jdbc.queryForObject(query, Integer.class, args);
  }
}
