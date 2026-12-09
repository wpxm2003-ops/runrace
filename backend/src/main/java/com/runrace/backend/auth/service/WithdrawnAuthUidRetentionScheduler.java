package com.runrace.backend.auth.service;

import com.runrace.backend.auth.repository.WithdrawnAuthUidRepository;
import com.runrace.backend.observability.service.ErrorLogService;
import com.runrace.backend.observability.service.SchedulerGuard;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 탈퇴 uid 차단 기록(withdrawn_auth_uid) 보존 기간 정리.
 *
 * <p>기록은 uid와 탈퇴 시각뿐이지만 필요한 만큼만 둔다. 막으려는 것은 탈퇴 전에 받아 둔 Firebase
 * 세션(ID 토큰 최대 1시간, Firebase 계정 삭제가 실패했으면 그 기기의 갱신 토큰)이 빈 계정을 다시
 * 만드는 일이다. 정상이면 Firebase 계정 삭제로 몇 분 안에 끝나고, 삭제가 실패한 경우를 대비해
 * 기본 30일 둔다. {@code runrace.auth.withdrawn-uid-retention-days}를 0 이하로 두면 정리하지 않는다.
 * UTC 고정 시각에 하루 한 번, 배치 상한을 두고 지운다(에러 로그 정리와 같은 방식, 단일 인스턴스 전제).
 */
@Component
@RequiredArgsConstructor
public class WithdrawnAuthUidRetentionScheduler {
  private static final Logger log = LoggerFactory.getLogger(WithdrawnAuthUidRetentionScheduler.class);

  private static final int BATCH_SIZE = 1_000;
  private static final int MAX_BATCHES = 50;

  private final WithdrawnAuthUidRepository repository;
  private final ErrorLogService errorLogService;

  @Value("${runrace.auth.withdrawn-uid-retention-days:30}")
  private int retentionDays;

  @Scheduled(cron = "0 50 4 * * *", zone = "UTC")
  public void purgeExpired() {
    SchedulerGuard.runIsolated(
        log,
        errorLogService,
        "withdrawn-uid-retention",
        "탈퇴 uid 차단 기록 정리",
        "retentionDays=" + retentionDays,
        this::purge);
  }

  /** 테스트에서 직접 호출한다(스케줄 트리거 없이 동작만 검증). */
  void purge() {
    if (retentionDays <= 0) return;
    OffsetDateTime cutoff = OffsetDateTime.now(ZoneOffset.UTC).minusDays(retentionDays);
    int total = 0;
    for (int batch = 0; batch < MAX_BATCHES; batch++) {
      int deleted = repository.deleteOlderThan(cutoff, BATCH_SIZE);
      total += deleted;
      if (deleted < BATCH_SIZE) break;
    }
    if (total > 0) {
      log.info("탈퇴 uid 차단 기록 {}건 정리 (기준 {} 이전)", total, cutoff);
    }
  }
}
