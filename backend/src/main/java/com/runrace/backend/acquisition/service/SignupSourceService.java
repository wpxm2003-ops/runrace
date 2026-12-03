package com.runrace.backend.acquisition.service;

import com.runrace.backend.acquisition.domain.SignupSource;
import com.runrace.backend.acquisition.dto.SignupSourceMetricsResponse;
import com.runrace.backend.acquisition.dto.SignupSourceMetricsResponse.Row;
import com.runrace.backend.acquisition.repository.SignupSourceRepository;
import com.runrace.backend.acquisition.repository.SignupSourceRepository.GroupRow;
import com.runrace.backend.common.IsoTime;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/** 가입 경로 기록과 관리자 집계. */
@Service
@RequiredArgsConstructor
public class SignupSourceService {
  /**
   * 가입 뒤 이 시간 안에 온 보고만 받는다. 클라이언트는 로그인 직후 보내지만, 보내기 전에 앱을
   * 닫거나 네트워크가 끊기면 다음 실행 때 보낸다. 기존 가입자가 새 기기에서 UTM 링크로 로그인해도
   * 소급되지 않게 하는 경계이기도 하다.
   */
  static final Duration REPORT_WINDOW = Duration.ofHours(24);
  /** 가입 후 첫 운동을 보는 기간. */
  static final Duration FIRST_WORKOUT_WINDOW = Duration.ofDays(7);

  private final SignupSourceRepository repository;

  /** @return 이번 요청으로 저장했으면 true(이미 기록됐거나 오래된 계정이면 false) */
  public boolean record(UUID userId, SignupSource value) {
    return record(userId, value, Instant.now());
  }

  boolean record(UUID userId, SignupSource value, Instant now) {
    OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
    return repository.recordIfFirst(userId, value, at, at.minus(REPORT_WINDOW));
  }

  public SignupSourceMetricsResponse metrics(List<String> excludedNames) {
    return metrics(excludedNames, Instant.now());
  }

  SignupSourceMetricsResponse metrics(List<String> excludedNames, Instant now) {
    OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
    List<GroupRow> groups = repository.countByGroup(at.minus(FIRST_WORKOUT_WINDOW), excludedNames);

    Map<Key, long[]> merged = new LinkedHashMap<>();
    for (GroupRow g : groups) {
      long[] sums = merged.computeIfAbsent(keyOf(g), k -> new long[4]);
      sums[0] += g.signups();
      sums[1] += g.firstWorkout();
      sums[2] += g.eligible();
      sums[3] += g.firstWorkoutEligible();
    }

    List<Row> rows = new ArrayList<>();
    long total = 0;
    for (var e : merged.entrySet()) {
      long[] s = e.getValue();
      rows.add(new Row(e.getKey().kind(), e.getKey().source(), e.getKey().medium(), s[0], s[1], s[2], s[3]));
      total += s[0];
    }
    rows.sort(Comparator.comparingLong(Row::signups).reversed()
        .thenComparing(Row::kind)
        .thenComparing(Row::source, Comparator.nullsLast(Comparator.naturalOrder()))
        .thenComparing(Row::medium, Comparator.nullsLast(Comparator.naturalOrder())));
    return new SignupSourceMetricsResponse(IsoTime.format(at), total, rows);
  }

  /** 출처 → referrer 도메인 → 직접 유입 순으로 경로를 정한다. */
  static Key keyOf(GroupRow g) {
    if (g.source() != null) return new Key("source", g.source(), g.medium());
    if (!g.reported()) return new Key("unreported", null, null);
    if (g.referrerDomain() != null) return new Key("referral", g.referrerDomain(), null);
    return new Key("direct", null, null);
  }

  record Key(String kind, String source, String medium) {
    Key {
      Objects.requireNonNull(kind);
    }
  }
}
