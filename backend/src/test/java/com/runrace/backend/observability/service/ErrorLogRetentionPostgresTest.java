package com.runrace.backend.observability.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;

import com.runrace.backend.observability.repository.AppErrorLogRepository;
import com.runrace.backend.support.PostgresJpaTestContext;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * 에러 로그 보존 기간 정리의 배치 삭제({@code delete ... where id in (select ... order by created_at
 * limit :batchSize)})를 실제 PostgreSQL에서. 배치 상한(1,000)을 넘는 양을 넣어 반복 루프까지 돈다.
 *
 * <p>이 쿼리는 V48에서 이름이 바뀐 옛 테이블({@code app_error_log})을 가리켜 매일 "relation does not
 * exist"로 실패하고 있었다 — 리포지토리를 목으로 바꾸는 단위 테스트로는 잡히지 않는다.
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class ErrorLogRetentionPostgresTest {
  private static PostgresJpaTestContext db;
  private static AppErrorLogRepository repository;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    repository = db.bean(AppErrorLogRepository.class);
  }

  @BeforeEach
  void clean() {
    db.truncate("error_log");
    jdbc = db.jdbc();
  }

  /** 한 번에 batchSize건만, 가장 오래된 것부터 지운다 — 기준 시각 이후 행은 건드리지 않는다. */
  @Test
  void batchDeletesOnlyTheOldestRowsBeforeCutoff() {
    OffsetDateTime cutoff = OffsetDateTime.parse("2026-09-01T00:00:00Z");
    insertLogs(cutoff.minusDays(3), 1);
    insertLogs(cutoff.minusDays(2), 1);
    insertLogs(cutoff.minusDays(1), 1);
    insertLogs(cutoff, 1); // 경계 — "<" 라 남는다
    insertLogs(cutoff.plusDays(1), 1);

    assertEquals(2, repository.deleteOlderThan(cutoff, 2));
    assertEquals(List.of(cutoff.minusDays(1).toInstant(), cutoff.toInstant(), cutoff.plusDays(1).toInstant()),
        remainingCreatedAt());

    assertEquals(1, repository.deleteOlderThan(cutoff, 2)); // batchSize 미만 → 더 지울 것 없음
    assertEquals(0, repository.deleteOlderThan(cutoff, 2));
    assertEquals(2, count());
  }

  /** 스케줄러 회차 — 배치를 여러 번 돌아 보존 기간이 지난 행을 모두 지우고 최근 행은 남긴다. */
  @Test
  void purgeLoopsUntilEverythingExpiredIsGone() {
    OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
    insertLogs(now.minusDays(200), 2_500); // 1,000 + 1,000 + 500
    insertLogs(now.minusDays(1), 3);
    ErrorLogRetentionScheduler scheduler =
        new ErrorLogRetentionScheduler(repository, mock(ErrorLogService.class));
    ReflectionTestUtils.setField(scheduler, "retentionDays", 90);

    scheduler.purge();

    assertEquals(3, count());
  }

  private void insertLogs(OffsetDateTime createdAt, int n) {
    jdbc.update("""
        insert into error_log (source, message, created_at)
        select 'backend', 'boom ' || g, ? from generate_series(1, ?) g
        """, createdAt, n);
  }

  private List<java.time.Instant> remainingCreatedAt() {
    return jdbc.queryForList("select created_at from error_log order by created_at", OffsetDateTime.class)
        .stream().map(OffsetDateTime::toInstant).toList();
  }

  private int count() {
    return jdbc.queryForObject("select count(*) from error_log", Integer.class);
  }
}
