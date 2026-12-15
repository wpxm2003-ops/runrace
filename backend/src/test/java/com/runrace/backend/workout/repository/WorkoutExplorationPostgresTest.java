package com.runrace.backend.workout.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.workout.service.WorkoutExplorationService;
import com.runrace.backend.workout.service.WorkoutExplorationService.Exploration;
import java.time.OffsetDateTime;
import java.util.List;

import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.ObjectMapper;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class WorkoutExplorationPostgresTest {
  private static final ObjectMapper MAPPER = new ObjectMapper();
  private static final OffsetDateTime FIRST = OffsetDateTime.parse("2016-01-01T00:00:00Z");
  private static final String REPEATED = """
      [{"lat":0.1252,"lng":-137.2225,"t":0},{"lat":0.1258,"lng":-137.2225,"t":10000},
       {"lat":0.1252,"lng":-137.2225,"t":20000}]
      """;
  private static final String UNIQUE = REPEATED.replace("0.125", "0.435");
  private static PostgresJpaTestContext db;
  private static WorkoutExplorationService service;

  @BeforeAll
  static void connect() {
    db = PostgresJpaTestContext.shared();
    service = new WorkoutExplorationService(db.jdbc(), MAPPER);
  }

  @BeforeEach
  void clean() {
    db.truncate("workout_session", "users");
  }

  @Test
  void includesEveryYearAndImportedRoutesWithoutReadingWorkoutDetails() {
    UUID runner = user();
    UUID other = user();
    long oldest = insert(runner, FIRST, "IMPORTED", UNIQUE);
    long oldRevisit = insert(runner, FIRST.plusDays(1), "GPS", UNIQUE);
    bulkInsert(runner, "select ?::jsonb as path", REPEATED, 160);
    long latest = insert(runner, FIRST.plusYears(10), "GPS", REPEATED.replace("0.125", "0.725"));
    insert(runner, FIRST.plusYears(11), "INDOOR", "[]");
    insert(runner, FIRST.plusYears(11), "IMPORTED", "[]");
    insert(runner, FIRST.plusYears(11), "GPS", "[{},null,{\"lat\":0.7252,\"lng\":-137.2225}]");
    // Stored route validity determines inclusion even if the source classified the workout as indoor.
    insert(other, FIRST, "INDOOR", UNIQUE);

    Exploration result = explore(runner);
    assertEquals(latest, result.workout().id());
    assertEquals(200, result.totalMeters());
    assertEquals(67, result.workout().newMeters());
    assertEquals(3, result.network().size());
    assertEquals(2, result.priorLineCount());
    assertEquals(67, select(runner, oldest).workout().newMeters());
    assertEquals(0, select(runner, oldRevisit).workout().newMeters());
    assertEquals("2016-01-01T09:00", select(runner, oldest).workout().startedAtLocal());
    assertEquals(67, explore(other).totalMeters());
    assertNull(select(other, latest).workout());

    // A late upload changes first-visit attribution by recorded time, not by insertion order.
    long delayed = insert(runner, FIRST.minusDays(1), "IMPORTED", UNIQUE);
    assertEquals(0, select(runner, oldest).workout().newMeters());
    db.jdbc().update("update workout_session set path_json = ?::jsonb where id = ?", REPEATED, delayed);
    assertEquals(67, select(runner, oldest).workout().newMeters());
    db.jdbc().update("delete from workout_session where id in (?, ?, ?)", delayed, oldRevisit, latest);
    Exploration afterDelete = explore(runner);
    assertEquals(133, afterDelete.totalMeters());
    assertTrue(afterDelete.discovered().isEmpty());
  }

  @Test
  void rejectsJumpsGapsJitterAndBoundaryNoiseAndWrapsTheDateline() {
    UUID runner = user();
    insert(runner, FIRST, "GPS", """
        [{"lat":8.1252,"lng":179.9997,"t":0},{"lat":8.1252,"lng":-179.9997,"t":20000}]
        """);
    insert(runner, FIRST, "GPS", """
        [{"lat":9.1252,"lng":-137.2225,"t":0},{"lat":9.1258,"lng":-137.2225,"t":12000,"breakBefore":true},
        {"lat":10.1252,"lng":-137.2225,"t":16000},{"lat":10.1258,"lng":-137.2225,"t":16001}]
        """);
    insert(runner, FIRST, "GPS", """
        [{"lat":0.1252,"lng":-137.2225},{"lat":0.12525,"lng":-137.2225},{"lat":0.1252,"lng":-137.2225}]
        """);
    insert(runner, FIRST, "GPS", REPEATED.replace("-137.2225", "-137.22201"));
    Exploration result = explore(runner);
    assertEquals(133, result.totalMeters());
    assertEquals(2, result.network().size());
    assertEquals(67, result.workout().newMeters());
  }

  @Test
  void streamsLargeHistoriesAndKeepsTheLongestRouteAndDensePoints() {
    UUID runner = user();
    String dense = """
        select jsonb_agg(jsonb_build_object('lat', 10.0005 + i * 0.000020,
          'lng', 20.0005, 't', i * 1000) order by i) as path
        from generate_series(0, %d) i
        """;
    bulkInsert(runner, dense.formatted(239), null, 1500);
    bulkInsert(runner, dense.formatted(99_999), null, 1);
    long longest = db.jdbc().queryForObject("select max(id) from workout_session where user_id = ?", Long.class, runner);

    long start = System.nanoTime();
    Exploration result = select(runner, longest);
    long millis = (System.nanoTime() - start) / 1_000_000;
    int bytes = MAPPER.writeValueAsBytes(result).length;
    long pathBytes = db.jdbc().queryForObject(
        "select sum(octet_length(path_json::text)) from workout_session where user_id = ?", Long.class, runner);
    System.out.printf("Exploration fixture: 1,501 workouts, 460,000 GPS points, %,d ms, %,d response bytes, %,d stored route text bytes%n",
        millis, bytes, pathBytes);
    assertTrue(Math.abs(result.totalMeters() - 222_388) <= 4);
    assertTrue(Math.abs(result.workout().newMeters() - 221_857) <= 4);
    assertTrue(bytes < pathBytes / 20);

    long[] warm = new long[5];
    for (int i = 0; i < warm.length; i++) warm[i] = timed(() -> assertEquals(result, select(runner, longest)));
    long ready = db.jdbc().queryForObject("""
        select count(*) from workout_exploration_projection p join workout_session w on p.workout_id = w.id
        where w.user_id = ? and w.exploration_revision = p.route_revision
        """, Long.class, runner);
    long summaryBytes = db.jdbc().queryForObject("""
        select sum(octet_length(p.lines::text)) from workout_exploration_projection p
        join workout_session w on p.workout_id = w.id where w.user_id = ?
        """, Long.class, runner);
    assertEquals(1501, ready);

    insert(runner, FIRST.minusDays(5), "GPS", UNIQUE);
    long missingBytes = db.jdbc().queryForObject("""
        select sum(octet_length(w.path_json::text)) from workout_session w
        where w.user_id = ? and not exists (
          select 1 from workout_exploration_projection p where p.workout_id = w.id)
        """, Long.class, runner);
    long[] concurrent = new long[3];
    try (var pool = Executors.newFixedThreadPool(3)) {
      List<Callable<Long>> requests = java.util.Collections.nCopies(3,
          () -> timed(() -> assertEquals(result.totalMeters() + 66.7, explore(runner).totalMeters(), 1.0)));
      var results = pool.invokeAll(requests);
      for (int i = 0; i < concurrent.length; i++) concurrent[i] = results.get(i).get();
    } catch (Exception failure) {
      throw new AssertionError(failure);
    }
    System.out.printf("Exploration projection: warm=%s ms, concurrent after insert=%s ms, projected lines=%d text bytes, missing raw=%d text bytes%n",
        java.util.Arrays.toString(warm), java.util.Arrays.toString(concurrent), summaryBytes, missingBytes);
    assertEquals(result.totalMeters() + 66.7, explore(runner).totalMeters(), 1.0);
    db.jdbc().update("update users set withdrawn_at = now() where id = ?", runner);
    assertNull(explore(runner).workout());
    assertEquals(0L, db.jdbc().queryForObject("select count(*) from workout_exploration_projection", Long.class));
  }

  private static long timed(Runnable operation) {
    long start = System.nanoTime();
    operation.run();
    return (System.nanoTime() - start) / 1_000_000;
  }

  @Test
  void boundsPayloadForManyDistinctStreets() {
    UUID runner = user();
    db.jdbc().update("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, duration_sec,
          distance_m, calories, path_json, workout_type)
        select ?, started, started at time zone 'Asia/Seoul', started + interval '4 minutes',
          240, 700, 100, route.path, 'GPS'
        from generate_series(0, 1499) r
        cross join lateral (select ?::timestamptz + r * interval '1 day' as started) dates
        cross join lateral (
          select jsonb_agg(jsonb_build_object('lat', 37.5 + r * .00015 + sin(i / 20.0) * .00004,
            'lng', 127.0 + i * .00004, 't', i * 1000) order by i) as path
          from generate_series(0, 199) i
        ) route
        """, runner, FIRST);
    long start = System.nanoTime();
    Exploration result = explore(runner);
    long coldMs = (System.nanoTime() - start) / 1_000_000;
    assertEquals(1500, result.network().size());
    int bytes = MAPPER.writeValueAsBytes(result).length;
    long warmMs = timed(() -> assertEquals(result, explore(runner)));
    assertTrue(bytes < 180_000, () -> "Projected response bytes: " + bytes);
    System.out.printf("Distinct streets fixture: 1,500 workouts, 300,000 GPS points, %,d ms cold, %,d ms warm, %,d bytes%n",
        coldMs, warmMs, bytes);
  }

  private Exploration explore(UUID user) {
    return db.inTx(tx -> service.forUser(user, null, false));
  }

  private Exploration select(UUID user, long id) {
    return db.inTx(tx -> service.forUser(user, id, false));
  }

  private UUID user() {
    UUID id = UUID.randomUUID();
    db.jdbc().update("insert into users (id, firebase_uid, created_at, row_version) values (?, ?, now(), 0)",
        id, "exploration-test-" + id);
    return id;
  }

  private void bulkInsert(UUID user, String pathQuery, String pathArgument, int count) {
    // PostgreSQL parses the single synthetic path once, then copies it for each historic workout.
    String sql = """
        with route as materialized (%s)
        insert into workout_session (user_id, started_at, started_at_local, ended_at,
          duration_sec, distance_m, calories, path_json, workout_type)
        select ?, d, d at time zone 'Asia/Seoul', d + interval '30 minutes', 1800, 5000, 100, path, 'GPS'
        from route, (select ?::timestamptz + i * interval '1 day' as d from generate_series(0, ?) i) days
        """.formatted(pathQuery);
    if (pathArgument == null) db.jdbc().update(sql, user, FIRST.plusDays(10), count - 1);
    else db.jdbc().update(sql, pathArgument, user, FIRST.plusDays(10), count - 1);
  }

  private long insert(UUID owner, OffsetDateTime start, String type, String path) {
    return db.jdbc().queryForObject("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, duration_sec,
          distance_m, calories, workout_type, external_source, imported_at, path_json)
        values (?, ?, ?, ?, 1800, 5000, 100, ?, ?, ?, ?::jsonb) returning id
        """, Long.class, owner, start, start.plusHours(9).toLocalDateTime(), start.plusMinutes(30), type,
        type.equals("IMPORTED") ? "HEALTH_CONNECT" : null, type.equals("IMPORTED") ? start : null, path);
  }
}
