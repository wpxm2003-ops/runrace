package com.runrace.backend.acquisition.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.acquisition.domain.SignupSource;
import com.runrace.backend.acquisition.dto.SignupSourceMetricsResponse;
import com.runrace.backend.acquisition.dto.SignupSourceMetricsResponse.Row;
import com.runrace.backend.acquisition.repository.SignupSourceRepository;
import com.runrace.backend.acquisition.repository.SignupSourceRepository.GroupRow;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SignupSourceServiceTest {
  /** 2026-12-04 12:00 KST. */
  private static final Instant NOW = Instant.parse("2026-12-04T03:00:00Z");
  private static final List<String> EXCLUDED = List.of("노광고");

  private final SignupSourceRepository repository = mock(SignupSourceRepository.class);
  private final SignupSourceService service = new SignupSourceService(repository);

  @Test
  void recordOnlyAcceptsAccountsCreatedWithinTheLast24Hours() {
    UUID userId = UUID.randomUUID();
    SignupSource value = SignupSource.of("blind", null, null, null);
    when(repository.recordIfFirst(eq(userId), eq(value), any(), any())).thenReturn(true);

    assertTrue(service.record(userId, value, NOW));

    verify(repository).recordIfFirst(
        userId,
        value,
        OffsetDateTime.parse("2026-12-04T03:00:00Z"),
        OffsetDateTime.parse("2026-12-03T03:00:00Z"));
  }

  @Test
  void metricsJudgeTheSevenDayWindowFromNow() {
    when(repository.countByGroup(any(), any())).thenReturn(List.of());

    SignupSourceMetricsResponse result = service.metrics(EXCLUDED, NOW);

    verify(repository).countByGroup(OffsetDateTime.parse("2026-11-27T03:00:00Z"), EXCLUDED);
    assertEquals(0, result.totalSignups());
    assertTrue(result.rows().isEmpty());
    assertEquals("2026-12-04T03:00Z", result.referenceTime());
  }

  /**
   * 경로는 출처 → referrer 도메인 → 직접 유입 순으로 정하고, 같은 경로의 칸 조합(예: 같은 출처에
   * referrer만 다른 행)은 한 행으로 합친다. 가입자가 많은 순으로 정렬한다.
   */
  @Test
  void groupsAreMergedIntoChannelsAndSortedBySignups() {
    when(repository.countByGroup(any(), any())).thenReturn(List.of(
        new GroupRow("blind", "community", null, true, 2, 1, 1, 0),
        new GroupRow("blind", "community", "teamblind.com", true, 1, 1, 1, 1),
        new GroupRow(null, null, "m.search.naver.com", true, 3, 3, 1, 1),
        new GroupRow(null, null, null, true, 1, 0, 0, 0),
        new GroupRow(null, null, null, false, 4, 4, 2, 2),
        new GroupRow("invite", null, null, true, 1, 0, 1, 0)));

    SignupSourceMetricsResponse result = service.metrics(EXCLUDED, NOW);

    assertEquals(12, result.totalSignups());
    assertEquals(List.of(
        new Row("unreported", null, null, 4, 2, 4, 2),
        new Row("referral", "m.search.naver.com", null, 3, 1, 3, 1),
        new Row("source", "blind", "community", 3, 2, 2, 1),
        new Row("direct", null, null, 1, 0, 0, 0),
        new Row("source", "invite", null, 1, 1, 0, 0)), result.rows());
  }

  @Test
  void sameSourceWithDifferentMediumStaysSeparate() {
    when(repository.countByGroup(any(), any())).thenReturn(List.of(
        new GroupRow("dcinside", "community", null, true, 1, 1, 0, 0),
        new GroupRow("dcinside", null, null, true, 1, 1, 1, 1)));

    List<Row> rows = service.metrics(EXCLUDED, NOW).rows();

    assertEquals(List.of(
        new Row("source", "dcinside", "community", 1, 0, 1, 0),
        new Row("source", "dcinside", null, 1, 1, 1, 1)), rows);
  }
}
