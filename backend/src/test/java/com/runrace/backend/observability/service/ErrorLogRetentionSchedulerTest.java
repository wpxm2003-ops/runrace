package com.runrace.backend.observability.service;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.runrace.backend.observability.repository.AppErrorLogRepository;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
class ErrorLogRetentionSchedulerTest {

  @Mock AppErrorLogRepository repository;
  @Mock ErrorLogService errorLogService;

  @InjectMocks ErrorLogRetentionScheduler scheduler;

  private void retentionDays(int days) {
    ReflectionTestUtils.setField(scheduler, "retentionDays", days);
  }

  @Test
  void deletesUntilABatchComesBackShort() {
    retentionDays(90);
    when(repository.deleteOlderThan(any(), anyInt())).thenReturn(1_000, 1_000, 7);

    scheduler.purgeExpired();

    verify(repository, times(3)).deleteOlderThan(any(), anyInt());
  }

  @Test
  void stopsAtTheBatchCeilingEvenWhenMoreRemains() {
    retentionDays(90);
    when(repository.deleteOlderThan(any(), anyInt())).thenReturn(1_000);

    scheduler.purgeExpired();

    verify(repository, times(50)).deleteOlderThan(any(), anyInt());
  }

  @Test
  void disabledWhenRetentionIsNotPositive() {
    retentionDays(0);

    scheduler.purgeExpired();

    verifyNoInteractions(repository);
  }

  @Test
  void cutoffIsRetentionDaysBeforeNow() {
    retentionDays(90);
    when(repository.deleteOlderThan(any(), anyInt())).thenReturn(0);
    OffsetDateTime before = OffsetDateTime.now(ZoneOffset.UTC).minusDays(90);

    scheduler.purgeExpired();

    ArgumentCaptor<OffsetDateTime> cutoff = ArgumentCaptor.forClass(OffsetDateTime.class);
    verify(repository).deleteOlderThan(cutoff.capture(), anyInt());
    OffsetDateTime after = OffsetDateTime.now(ZoneOffset.UTC).minusDays(90);
    assertTrue(!cutoff.getValue().isBefore(before) && !cutoff.getValue().isAfter(after));
  }

  @Test
  void swallowsRepositoryFailure() {
    retentionDays(90);
    when(repository.deleteOlderThan(any(), anyInt())).thenThrow(new RuntimeException("deadlock"));

    scheduler.purgeExpired();

    verify(errorLogService).recordServiceError(any(), any(), any(), any(), any());
  }
}
