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
  /** 가입 후 첫 운동을 보는 기간. */
  static final Duration FIRST_WORKOUT_WINDOW = Duration.ofDays(7);

  private final SignupSourceRepository repository;

  /** @return 이번 요청으로 저장했으면 true(이미 기록됐거나 오래된 계정이면 false) */
  public boolean record(UUID userId, SignupSource value) {
    return record(userId, value, Instant.now());
  }

  boolean record(UUID userId, SignupSource value, Instant now) {
    OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
    return repository.recordIfFirst(userId, value, at, at.minus(SignupSource.REPORT_WINDOW));
  }

  public SignupSourceMetricsResponse metrics(List<String> excludedNames) {
    return metrics(excludedNames, Instant.now());
  }

  SignupSourceMetricsResponse metrics(List<String> excludedNames, Instant now) {
    OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
    List<GroupRow> groups = repository.countByGroup(at.minus(FIRST_WORKOUT_WINDOW), excludedNames);

    Map<Key, Counts> merged = new LinkedHashMap<>();
    for (GroupRow g : groups) {
      merged.merge(keyOf(g), Counts.of(g), Counts::plus);
    }

    List<Row> rows = new ArrayList<>();
    long total = 0;
    for (var e : merged.entrySet()) {
      Key k = e.getKey();
      Counts c = e.getValue();
      rows.add(new Row(k.kind(), k.source(), k.medium(),
          c.signups(), c.firstWorkout(), c.eligible(), c.firstWorkoutEligible()));
      total += c.signups();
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

  /**
   * 한 경로로 합친 집계 — {@link #keyOf}가 여러 그룹 행을 같은 경로로 묶을 수 있어 더한다.
   * GroupRow와 Row는 필드 순서가 달라(eligible·firstWorkout) 위치가 아니라 이름으로만 옮긴다.
   */
  record Counts(long signups, long firstWorkout, long eligible, long firstWorkoutEligible) {
    static Counts of(GroupRow g) {
      return new Counts(g.signups(), g.firstWorkout(), g.eligible(), g.firstWorkoutEligible());
    }

    Counts plus(Counts o) {
      return new Counts(signups + o.signups, firstWorkout + o.firstWorkout,
          eligible + o.eligible, firstWorkoutEligible + o.firstWorkoutEligible);
    }
  }
}
