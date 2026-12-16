package com.runrace.backend.firstuse;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.sql.DriverManager;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class FirstUseMigrationPostgresTest {
  @Test
  void v95UpgradePreservesExistingWorkoutAndNeverGrantsConsent() throws Exception {
    String url = System.getenv("RUNRACE_IT_DB_URL");
    String user = System.getenv("RUNRACE_IT_DB_USER");
    String password = System.getenv("RUNRACE_IT_DB_PASSWORD");
    String db = "runrace_first_use_upgrade_" + UUID.randomUUID().toString().replace("-", "");
    try (var connection = DriverManager.getConnection(url, user, password);
         var sql = connection.createStatement()) {
      sql.execute("create database " + db);
      try {
        var source = new DriverManagerDataSource(url.replaceFirst("/[^/?]+(\\?|$)", "/" + db + "$1"), user, password);
        Flyway.configure().dataSource(source).target("95").load().migrate();
        var jdbc = new JdbcTemplate(source);
        UUID id = UUID.randomUUID();
        jdbc.update("insert into users (id, firebase_uid, row_version) values (?, 'legacy-synthetic', 0)", id);
        jdbc.update("""
            insert into workout_session (user_id, started_at, started_at_local, ended_at,
              distance_m, duration_sec, calories, path_json)
            values (?, now(), now(), now(), 0, 19, 0, '[{"lat":37.5,"lng":127}]')
            """, id);
        assertNull(jdbc.queryForObject("select to_regclass('public.first_use_consent')::text", String.class));
        assertEquals(1, Flyway.configure().dataSource(source).target("96").load().migrate().migrationsExecuted);
        assertEquals(19, jdbc.queryForObject("select duration_sec from workout_session where user_id = ?", Integer.class, id));
        assertEquals(37.5, jdbc.queryForObject("select (path_json->0->>'lat')::double precision from workout_session where user_id = ?",
            Double.class, id));
        assertEquals(0, jdbc.queryForObject("select count(*) from first_use_consent", Integer.class));
        assertEquals(0, jdbc.queryForObject("select count(*) from first_use_event", Integer.class));
        assertEquals(1, Flyway.configure().dataSource(source).load().migrate().migrationsExecuted);
        assertNull(jdbc.queryForObject("select mission_local_date from workout_session where user_id = ?",
            java.time.LocalDate.class, id));
        assertEquals(37.5, jdbc.queryForObject("select (path_json->0->>'lat')::double precision from workout_session where user_id = ?",
            Double.class, id));
      } finally {
        sql.execute("drop database " + db + " with (force)");
      }
    }
  }
}
