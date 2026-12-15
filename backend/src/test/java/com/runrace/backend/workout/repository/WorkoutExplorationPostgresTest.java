package com.runrace.backend.workout.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.workout.service.LegacyWorkoutExplorationService;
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
import tools.jackson.databind.node.ArrayNode;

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
  void recoversStoredV95GapsWithoutChangingHistoryOrMatchingAcrossUncertainEdges() {
    UUID runner = user();
    var points = MAPPER.createArrayNode();
    for (int i = 0; i < 25; i++) addPoint(points, -151.123456, (411_111 + i * 145) / 1e6, null);
    points.addObject().put("lng", -151.123456).put("lat", .415669).put("t", 130_000);
    long restored = insert(runner, FIRST, "GPS", points.toString());
    // In another area the client total omitted the rounded boundary edge.
    var partialPoints = points.deepCopy();
    partialPoints.forEach(p -> ((tools.jackson.databind.node.ObjectNode) p).put("lng", -154.123456));
    partialPoints.addObject().put("lng", -154.123456).put("lat", .416389).put("t", 150_000);
    long partial = insert(runner, FIRST.plusDays(1), "GPS", partialPoints.toString());
    db.jdbc().update("update workout_session set gps_distance_check = 'V1_AMBIGUOUS_GAP', "
        + "distance_m = case when id = ? then 507 else 467 end where id in (?, ?)", restored, restored, partial);
    long excluded = insert(runner, FIRST.plusDays(2), "GPS", UNIQUE);
    db.jdbc().update("update workout_session set gps_distance_check = 'V1_MISMATCH' where id = ?", excluded);

    var recovered = select(runner, restored);
    assertEquals(507, recovered.workout().newMeters());
    assertNull(recovered.routeStatus());
    var split = select(runner, partial);
    assertEquals("PARTIAL", split.routeStatus());
    assertEquals(467, split.workout().newMeters());
    assertEquals(2, split.discovered().size());
    assertEquals(split, select(runner, partial));
    var omitted = select(runner, excluded);
    assertEquals("EXCLUDED", omitted.routeStatus());
    assertNull(omitted.workout());
    assertEquals(split.network(), omitted.network());
    assertEquals(split.totalMeters(), omitted.totalMeters());

    var legacyService = new LegacyWorkoutExplorationService(db.jdbc(), MAPPER);
    var legacy = db.inTx(tx -> legacyService.forUser(runner));
    assertEquals(List.of(partial, restored), legacy.workouts().stream().map(w -> w.id()).toList());
    assertEquals(legacy, db.inTx(tx -> legacyService.forUser(runner)));
    assertEquals(2L, db.jdbc().queryForObject(
        "select count(*) from workout_session where gps_distance_check = 'V1_AMBIGUOUS_GAP'", Long.class));

    long later = insert(runner, FIRST.plusDays(3), "GPS", partialPoints.toString());
    assertTrue(select(runner, later).workout().newMeters() >= 100);
  }

  @Test
  void replaysOldProjectionsAndKeepsOnlySupportedDiscoveriesInTotalsAndLines() {
    UUID runner = user();
    long first = insert(runner, FIRST, "GPS", route(null, 0, 0, 400, 0));
    String noisy = route(null, 0, 0, 40, 0, 65, 8, 90, 0, 140, 0, 165, -8, 190, 0, 400, 0);
    long oldRevisit = insert(runner, FIRST.plusDays(1), "GPS", noisy);
    long secondRevisit = insert(runner, FIRST.plusDays(2), "GPS",
        route(null, 0, 0, 40, 0, 65, -8, 90, 0, 140, 0, 165, 8, 190, 0, 400, 0));
    long recent = insert(runner, FIRST.plusYears(10), "GPS",
        route(null, 0, 0, 140, 0, 174, 34, 208, 0, 400, 0));
    // Old versions must not supply routes for the new replay, even when their revision matches.
    db.jdbc().update("""
        insert into workout_exploration_projection (workout_id, algorithm_version, route_revision, cells, lines)
        select id, version, exploration_revision, '{}'::text[], '{}'::text[]
        from workout_session cross join (values (2), (3), (4)) as old_versions(version)
        where user_id = ?
        """, runner);

    Exploration cold = explore(runner);
    assertEquals(recent, cold.workout().id());
    assertEquals(496, cold.totalMeters());
    assertEquals(96, cold.workout().newMeters());
    assertEquals(1, cold.discovered().size());
    assertEquals(2, cold.network().size());
    assertEquals(1, cold.priorLineCount());
    assertEquals(400, select(runner, first).workout().newMeters());
    for (long revisit : List.of(oldRevisit, secondRevisit)) {
      Exploration past = select(runner, revisit);
      assertEquals(0, past.workout().newMeters());
      assertTrue(past.discovered().isEmpty());
      assertEquals(1, past.previous().size());
      assertEquals(400, past.totalMeters());
    }
    Exploration summary = db.inTx(tx -> service.forUser(runner, recent, true));
    assertEquals(cold.workout(), summary.workout());
    assertEquals(cold.totalMeters(), summary.totalMeters());
    assertTrue(summary.discovered().isEmpty());
    assertEquals(cold, explore(runner));
    assertEquals(4L, db.jdbc().queryForObject("""
        select count(*) from workout_exploration_projection where algorithm_version = 5
        """, Long.class));
    assertTrue(db.jdbc().queryForObject("""
        select path_json = ?::jsonb and distance_m = 5000 from workout_session where id = ?
        """, Boolean.class, noisy, oldRevisit));
  }

  @Test
  void colorsAShortDetourNavyEvenWhenDenseAccuracySupportsIt() {
    UUID runner = user();
    insert(runner, FIRST, "GPS", route(1, 0, 0, 400, 0));
    double[] detour = {0, 0, 96, 0, 102, 5, 108, 0, 400, 0};
    long unknown = insert(runner, FIRST.plusDays(1), "GPS", route(null, detour));
    long precise = insert(runner, FIRST.plusDays(2), "GPS", route(1, detour));

    assertEquals(0, select(runner, unknown).workout().newMeters());
    Exploration supported = select(runner, precise);
    assertEquals(0, supported.workout().newMeters());
    assertEquals(400, supported.totalMeters());
    assertEquals(1, supported.network().size());
    assertEquals(1, supported.previous().size());
    assertTrue(supported.discovered().isEmpty());
    assertTrue(supported.previous().stream().noneMatch(line -> line.contains("!") || line.contains(":")));
    assertEquals(supported, select(runner, precise));
    // Use a separate owner for the independent parallel route, without the intervening detour.
    UUID parallelRunner = user();
    insert(parallelRunner, FIRST, "GPS", route(1, 0, 0, 400, 0));
    long independent = insert(parallelRunner, FIRST.plusDays(1), "GPS", route(1, 0, 6, 400, 6));
    assertEquals(400, select(parallelRunner, independent).workout().newMeters());
    assertNull(select(parallelRunner, precise).workout());
  }

  @Test
  void rebuildsRepeatEvidenceAfterAnEarlierSyncEditOrDeleteWithoutUsingFutureObservations() {
    UUID runner = user();
    String reference = route(null, 0, 0, 300, 0);
    String shifted = route(null, 0, 6, 300, 6);
    String drift = route(null, 0, 0, 100, 0, 125, 12, 157, 12, 182, 0, 300, 0);
    insert(runner, FIRST, "GPS", reference);
    insert(runner, FIRST.plusDays(1), "GPS", shifted);
    long target = insert(runner, FIRST.plusDays(3), "GPS", drift);
    Exploration original = select(runner, target);
    assertTrue(original.workout().newMeters() >= 50);
    insert(runner, FIRST.plusDays(4), "GPS", shifted);
    assertEquals(original, select(runner, target));

    long synced = insert(runner, FIRST.plusDays(2), "IMPORTED", shifted);
    Exploration replayed = select(runner, target);
    assertEquals(0, replayed.workout().newMeters());
    assertEquals(300, replayed.totalMeters());
    assertTrue(replayed.discovered().isEmpty());
    assertEquals(original.workout().distanceMeters(), replayed.workout().distanceMeters());
    assertTrue(db.jdbc().queryForObject("""
        select path_json = ?::jsonb and distance_m = 5000 from workout_session where id = ?
        """, Boolean.class, drift, target));

    db.jdbc().update("update workout_session set path_json = ?::jsonb where id = ?", reference, synced);
    assertEquals(original, select(runner, target));
    db.jdbc().update("delete from workout_session where id = ?", synced);
    assertEquals(original, select(runner, target));
  }

  private static String route(Integer accuracy, double... coordinates) {
    double degreesPerMeter = Math.toDegrees(1 / 6_371_000.0);
    var points = MAPPER.createArrayNode();
    for (int i = 0; i < coordinates.length - 2; i += 2) {
      double dx = coordinates[i + 2] - coordinates[i];
      double dy = coordinates[i + 3] - coordinates[i + 1];
      int steps = (int) Math.ceil(Math.hypot(dx, dy) / 5);
      for (int step = 0; step < steps; step++) {
        addPoint(points, degreesPerMeter * (coordinates[i] + dx * step / steps),
            degreesPerMeter * (coordinates[i + 1] + dy * step / steps), accuracy);
      }
    }
    addPoint(points, degreesPerMeter * coordinates[coordinates.length - 2],
        degreesPerMeter * coordinates[coordinates.length - 1], accuracy);
    return MAPPER.writeValueAsString(points);
  }

  private static void addPoint(ArrayNode points, double lng, double lat, Integer accuracy) {
    long time = points.size() * 4_000L;
    var point = points.addObject().put("lng", lng).put("lat", lat).put("t", time);
    if (accuracy != null) point.put("accuracy", accuracy);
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
    long longest = db.jdbc().queryForObject("""
        update workout_session w set started_at = started_at + interval '1500 days',
          started_at_local = started_at_local + interval '1500 days',
          ended_at = ended_at + interval '1500 days'
        where id = (select max(id) from workout_session where user_id = ?)
        returning id
        """, Long.class, runner);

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
