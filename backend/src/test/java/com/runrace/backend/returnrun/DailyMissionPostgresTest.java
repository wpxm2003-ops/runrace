package com.runrace.backend.returnrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.support.PostgresJpaTestContext;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class DailyMissionPostgresTest {
  private static final LocalDate DAY = LocalDate.parse("2026-12-17");
  private static final ZoneId ZONE = ZoneId.of("Asia/Seoul");
  private UUID user;
  private JdbcTemplate jdbc;
  private PersonalRunRepository repository;

  @BeforeEach
  void setup() {
    var db = PostgresJpaTestContext.shared();
    db.truncate("users");
    jdbc = db.jdbc();
    repository = new PersonalRunRepository(JdbcClient.create(jdbc));
    user = createUser();
  }

  @Test
  void exactGoalsRollForwardOncePerDateAndRestDoesNotReset() {
    add(user, DAY, 0, 19, "GPS", null);
    assertEquals(0, view(DAY).today().distanceM());
    add(user, DAY, 300, 90, "GPS", null);
    assertEquals(200L, view(DAY).today().goalM() - view(DAY).today().distanceM());
    add(user, DAY, 199, 55, "GPS", null);
    check(DAY, 499, 500, false, 500);
    add(user, DAY, 1, 10, "GPS", null);
    check(DAY, 500, 500, true, 1000);
    add(user, DAY, 1250, 420, "GPS", null);
    check(DAY, 1750, 500, true, 1000);

    check(DAY.plusDays(1), 0, 1000, false, 1000);
    add(user, DAY.plusDays(2), 999, 500, "GPS", null);
    check(DAY.plusDays(2), 999, 1000, false, 1000);
    add(user, DAY.plusDays(2), 1, 10, "INDOOR", "/uploads/fixture/photo.png");
    check(DAY.plusDays(2), 1000, 1000, true, 1500);
    add(user, DAY.plusDays(3), 1499, 650, "GPS", null);
    check(DAY.plusDays(3), 1499, 1500, false, 1500);
    long last = add(user, DAY.plusDays(3), 1, 10, "GPS", null);
    check(DAY.plusDays(3), 1500, 1500, true, 1500);
    assertEquals(3, view(DAY.plusDays(3)).week().stream().filter(DailyMission.Day::complete).count());
    jdbc.update("delete from workout_session where id = ?", last);
    check(DAY.plusDays(3), 1499, 1500, false, 1500);
  }

  @Test
  void onlyDirectOwnedAndPhotoBackedSessionsCountAndExistingRunnersStartAtOngoingGoal() {
    add(user, DAY, 2000, 400, "INDOOR", null);
    add(user, DAY, 2000, 400, "IMPORTED", null);
    add(user, DAY, 700, 0, "GPS", null);
    add(createUser(), DAY, 2000, 400, "GPS", null);
    check(DAY, 0, 500, false, 500);
    add(user, DAY.minusDays(15), 1510, 500, "GPS", null);
    check(DAY, 0, 1500, false, 1500);
    assertEquals(DAY.minusDays(6), view(DAY).week().getFirst().date());
    assertEquals(DAY.plusDays(1).atStartOfDay(ZONE).toInstant(), view(DAY).nextDayAt());
  }

  private void check(LocalDate day, long distance, int goal, boolean achieved, int tomorrow) {
    var progress = view(day);
    assertEquals(distance, progress.today().distanceM());
    assertEquals(goal, progress.today().goalM());
    assertEquals(tomorrow, progress.tomorrowGoalM());
    if (achieved) assertTrue(progress.today().complete()); else assertFalse(progress.today().complete());
  }

  private DailyMission view(LocalDate date) {
    var now = date.atTime(18, 0).atZone(ZONE).toOffsetDateTime();
    return repository.dailyMission(user, date, now, date.plusDays(1).atStartOfDay(ZONE).toInstant());
  }

  private UUID createUser() {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into users(id, firebase_uid, row_version) values (?, ?, 0)", id, "fixture-" + id);
    return id;
  }

  private long add(UUID id, LocalDate day, int distance, int duration, String type, String photo) {
    OffsetDateTime at = day.atTime(8, 0).atZone(ZONE).toOffsetDateTime();
    boolean imported = "IMPORTED".equals(type);
    return jdbc.queryForObject("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at,
          distance_m, duration_sec, calories, path_json, workout_type, image_url, created_at, external_source, imported_at)
        values (?, ?, ?, ?, ?, ?, 0, '[]', ?, ?, ?, ?, ?)
        returning id
        """, Long.class, id, at, at.toLocalDateTime(), at.plusSeconds(duration), distance, duration, type, photo,
        at.plusSeconds(duration), imported ? "HEALTH_CONNECT" : null, imported ? at.plusSeconds(duration) : null);
  }
}
