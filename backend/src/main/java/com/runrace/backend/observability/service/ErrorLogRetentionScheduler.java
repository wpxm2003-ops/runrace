package com.runrace.backend.observability.service;

import com.runrace.backend.observability.repository.AppErrorLogRepository;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 에러 로그(error_log) 보존 기간 정리. 운영 확인용이라 오래된 행은 쓸모가 없는데, 삭제 경로가
 * 없으면 장애가 날 때마다 행이 쌓여 무한히 자란다. 스택·요청 경로·사용자 id가 담겨 있어 오래 둘
 * 이유도 없다.
 *
 * <p>활동 이력 정리({@code ActivityHistoryRetentionScheduler})와 같은 방식이다 — UTC 고정 시각에
 * 하루 한 번, 배치 상한을 두고 지운다. {@code runrace.observability.error-log-retention-days}
 * (기본 90일)를 0 이하로 두면 비활성화한다. 단일 인스턴스 전제.
 */
@Component
@RequiredArgsConstructor
public class ErrorLogRetentionScheduler {
  private static final Logger log = LoggerFactory.getLogger(ErrorLogRetentionScheduler.class);

  private final AppErrorLogRepository repository;
  private final ErrorLogService errorLogService;

  @Value("${runrace.observability.error-log-retention-days:90}")
  private int retentionDays;

  @Scheduled(cron = "0 40 4 * * *", zone = "UTC")
  public void purgeExpired() {
    SchedulerGuard.runIsolated(
        log,
        errorLogService,
        "error-log-retention",
        "에러 로그 보존 기간 정리",
        "retentionDays=" + retentionDays,
        this::purge);
  }

  /** 테스트에서 직접 호출한다(스케줄 트리거 없이 동작만 검증). */
  void purge() {
    if (retentionDays <= 0) return;
    OffsetDateTime cutoff = OffsetDateTime.now(ZoneOffset.UTC).minusDays(retentionDays);
    int total = BatchedPurge.run(limit -> repository.deleteOlderThan(cutoff, limit));
    if (total > 0) {
      log.info("에러 로그 {}건 정리 (기준 {} 이전)", total, cutoff);
    }
  }
}
