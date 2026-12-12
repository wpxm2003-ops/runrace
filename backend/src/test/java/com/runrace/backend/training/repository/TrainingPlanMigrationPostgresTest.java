package com.runrace.backend.training.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.DriverManager;
import java.time.OffsetDateTime;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class TrainingPlanMigrationPostgresTest {
  @Test
  void upgradesV35PlansAndBackfillsAssessmentIndependentlyOfEdits() throws Exception {
    String adminUrl = System.getenv("RUNRACE_IT_DB_URL");
    String user = System.getenv("RUNRACE_IT_DB_USER");
    String password = System.getenv("RUNRACE_IT_DB_PASSWORD");
    String database = "runrace_plan_upgrade_" + UUID.randomUUID().toString().replace("-", "");
    try (var connection = DriverManager.getConnection(adminUrl, user, password);
         var sql = connection.createStatement()) {
      sql.execute("create database " + database);
      try {
        DataSource source = new DriverManagerDataSource(
            adminUrl.replaceFirst("/[^/?]+(\\?|$)", "/" + database + "$1"), user, password);
        JdbcTemplate jdbc = new JdbcTemplate(source);
        migrate(source, "35");
        OffsetDateTime created = OffsetDateTime.parse("2026-10-01T00:00:00Z");
        UUID legacyTwo = insertV35Plan(jdbc, 2, created);
        UUID legacyThree = insertV35Plan(jdbc, 3, created);
        migrate(source, "87");
        OffsetDateTime tested = created.plusDays(30);
        jdbc.update("""
            insert into nsm_retest_log (user_id, vdot, threshold_pace_sec, source_distance_m, source_time_sec, created_at)
            values (?, 45, 280, 5000, 1320, ?)
            """, legacyThree, tested);
        migrate(source, "latest");

        assertEquals("1,5", jdbc.queryForObject(
            "select sub_t_days from training_plan where user_id = ?", String.class, legacyTwo));
        assertEquals("1,3,5", jdbc.queryForObject(
            "select sub_t_days from training_plan where user_id = ?", String.class, legacyThree));
        assertTrue(jdbc.queryForObject("""
            select last_assessment_at = ? and updated_at = ? and sessions_per_week = 2
            from training_plan where user_id = ?
            """, Boolean.class, created, created.plusDays(40), legacyTwo));
        assertTrue(jdbc.queryForObject("select last_assessment_at = ? from training_plan where user_id = ?",
            Boolean.class, tested, legacyThree));
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(
            "update training_plan set sessions_per_week = 3 where user_id = ?", legacyTwo));
      } finally {
        sql.execute("drop database " + database + " with (force)");
      }
    }
  }

  private static void migrate(DataSource source, String target) {
    Flyway.configure().dataSource(source).locations("classpath:db/migration").target(target).load().migrate();
  }

  private static UUID insertV35Plan(JdbcTemplate jdbc, int sessions, OffsetDateTime created) {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into app_user (id, firebase_uid) values (?, ?)", id, "uid-" + id);
    jdbc.update("""
        insert into training_plan
          (user_id, vdot, threshold_pace_sec, sessions_per_week, source_distance_m, source_time_sec, created_at, updated_at)
        values (?, 45, 280, ?, 5000, 1320, ?, ?)
        """, id, sessions, created, created.plusDays(40));
    return id;
  }
}
