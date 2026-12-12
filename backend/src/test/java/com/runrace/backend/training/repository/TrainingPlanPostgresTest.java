package com.runrace.backend.training.repository;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.training.dto.TrainingPlanRequest;
import com.runrace.backend.training.dto.TrainingPlanResponse;
import com.runrace.backend.training.service.TrainingPlanService;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.OffsetDateTime;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;

@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class TrainingPlanPostgresTest {
  private static PostgresJpaTestContext db;
  private static TrainingPlanService service;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    service = new TrainingPlanService(db.bean(TrainingPlanRepository.class),
        db.bean(NsmRetestLogRepository.class), db.bean(AppUserRepository.class));
  }

  @BeforeEach
  void clean() {
    db.truncate("users");
    jdbc = db.jdbc();
  }

  @Test
  void simultaneousFirstSavesCommitOnePlanAndOneAssessment() throws Exception {
    UUID user = insertUser();
    CountDownLatch firstSaved = new CountDownLatch(1);
    CountDownLatch secondStarted = new CountDownLatch(1);
    try (var threads = Executors.newFixedThreadPool(2)) {
      var first = threads.submit(() -> db.inTx(s -> {
        var plan = service.save(user, request(1320, 1, 3));
        assertTrue(db.isRowLockedElsewhere("users", user));
        firstSaved.countDown();
        await(secondStarted);
        return plan;
      }));
      var second = threads.submit(() -> {
        await(firstSaved);
        return db.inTx(s -> {
          secondStarted.countDown();
          return service.save(user, request(1320, 2, 5));
        });
      });

      assertEquals(first.get(20, TimeUnit.SECONDS).getId(), second.get(20, TimeUnit.SECONDS).getId());
    }
    assertEquals(1, jdbc.queryForObject("select count(*) from training_plan", Integer.class));
    assertEquals(1, jdbc.queryForObject("select count(*) from nsm_retest_log", Integer.class));
    assertArrayEquals(new int[] {2, 5}, TrainingPlanResponse.from(service.getActive(user).orElseThrow()).subTDays());
  }

  @Test
  void scheduleOnlySaveKeepsLastAssessmentWhileNewSourceAdvancesIt() {
    UUID user = insertUser();
    db.inTx(s -> service.save(user, request(1320, 1, 3)));
    OffsetDateTime previous = OffsetDateTime.now().minusDays(29).withNano(0);
    jdbc.update("update training_plan set last_assessment_at = ?, updated_at = ? where user_id = ?",
        previous, previous, user);
    jdbc.update("update nsm_retest_log set created_at = ? where user_id = ?", previous, user);

    db.inTx(s -> service.save(user, request(1320, 2, 5)));
    TrainingPlanResponse scheduleOnly = TrainingPlanResponse.from(service.getActive(user).orElseThrow());
    assertEquals(previous.toInstant(), scheduleOnly.lastAssessmentAt().toInstant());
    assertTrue(scheduleOnly.updatedAt().isAfter(previous));
    assertEquals(1, jdbc.queryForObject("select count(*) from nsm_retest_log", Integer.class));

    db.inTx(s -> service.save(user, request(1300, 2, 5)));
    TrainingPlanResponse retested = TrainingPlanResponse.from(service.getActive(user).orElseThrow());
    assertTrue(retested.lastAssessmentAt().isAfter(previous));
    assertEquals(2, jdbc.queryForObject("select count(*) from nsm_retest_log", Integer.class));
  }

  private static TrainingPlanRequest request(int sourceTime, int... days) {
    return new TrainingPlanRequest(45, 280, days, 5000, sourceTime, null);
  }

  private UUID insertUser() {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into users (id, firebase_uid, created_at, row_version) values (?, ?, now(), 0)",
        id, "uid-" + id);
    return id;
  }

  private static void await(CountDownLatch latch) {
    try {
      assertTrue(latch.await(10, TimeUnit.SECONDS));
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new AssertionError(e);
    }
  }
}
