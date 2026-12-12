package com.runrace.backend.training.service;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.training.domain.NsmRetestLog;
import com.runrace.backend.training.domain.NsmSessionLog;
import com.runrace.backend.training.dto.NsmBlockReportResponse;
import com.runrace.backend.training.dto.NsmMyReportResponse;
import com.runrace.backend.training.dto.NsmRetestPointDto;
import com.runrace.backend.training.dto.NsmSharedReportResponse;
import com.runrace.backend.training.repository.NsmReportShareRepository;
import com.runrace.backend.training.repository.NsmRetestLogRepository;
import com.runrace.backend.training.repository.NsmSessionLogRepository;
import com.runrace.backend.user.repository.AppUserRepository;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * NSM 성장 리포트 — 소유자 조회와 명시적으로 공유한 블록 요약을 제공한다.
 * training_plan은 upsert라 과거 값이 없으므로 전부 nsm_retest_log/nsm_session_log에서 재구성한다.
 */
@Service
@RequiredArgsConstructor
public class NsmReportService {

  /**
   * sub-T 렙당 소요 분(SHORT=3, MEDIUM=6, LONG=10) — frontend/src/lib/nsm.ts의 repAmount와 동일해야 한다.
   * 이 값은 방법론 자체가 정의하는 세션 길이라 잘 안 바뀌지만, 만약 nsm.ts 쪽 렙 시간을 바꾸면
   * 여기도 함께 맞춰야 리포트의 "총 훈련 시간"이 정확해진다.
   */
  private static final Map<String, Integer> KIND_MINUTES_PER_REP = Map.of(
      "SHORT", 3, "MEDIUM", 6, "LONG", 10);

  /** 마이 리포트에 담을 최대 재측정 개수(그래프 폭 방어) — 4주 주기 기준 약 4년치. */
  private static final int MAX_RETEST_POINTS = 52;
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final Pattern SHARE_TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");

  private final NsmRetestLogRepository retestLogRepository;
  private final NsmSessionLogRepository sessionLogRepository;
  private final NsmReportShareRepository shareRepository;
  private final AppUserRepository appUserRepository;

  private static long totalMinutes(List<NsmSessionLog> logs) {
    long minutes = 0;
    for (NsmSessionLog log : logs) {
      Integer perRep = KIND_MINUTES_PER_REP.get(log.getSessionKind());
      if (perRep == null) continue;
      Integer repsDone = log.getRepsDone();
      if (repsDone != null) minutes += (long) perRep * repsDone;
    }
    return minutes;
  }

  /** 내 성장 리포트 — 역치 추이(최근 {@value #MAX_RETEST_POINTS}개) + 전 기간 누적. */
  @Transactional(readOnly = true)
  public NsmMyReportResponse myReport(UUID userId) {
    List<NsmRetestLog> all = retestLogRepository.findByUserIdOrderByCreatedAtAsc(userId);
    List<NsmRetestLog> retests = all.size() > MAX_RETEST_POINTS
        ? all.subList(all.size() - MAX_RETEST_POINTS, all.size())
        : all;

    List<NsmSessionLog> completed = sessionLogRepository.findByUserIdAndCompletedIsTrue(userId);

    Long latestBlockRetestId = all.size() >= 2 ? all.get(all.size() - 1).getId() : null;

    return new NsmMyReportResponse(
        retests.stream().map(NsmRetestPointDto::from).toList(),
        completed.size(),
        totalMinutes(completed),
        latestBlockRetestId);
  }

  /** The full block and sharing status are visible only to the owner. */
  @Transactional(readOnly = true)
  public NsmBlockReportResponse blockReport(UUID userId, long retestId) {
    NsmRetestLog end = ownedRetest(userId, retestId);
    NsmRetestLog start = previousRetest(end);

    List<NsmSessionLog> inBlock = sessionLogRepository
        .findByUserIdAndCompletedIsTrueAndCompletedAtGreaterThanEqualAndCompletedAtLessThan(
            userId, start.getCreatedAt(), end.getCreatedAt());

    // 대시보드(BlocksList)의 계산과 동일한 규칙: 일 단위 반올림, 최소 1일.
    // toDays()는 내림이라 같은 날 재측정이 "0일간의 기록"으로 보인다.
    long days = Math.max(1, Math.round(
        Duration.between(start.getCreatedAt(), end.getCreatedAt()).toMillis() / 86_400_000.0));

    return new NsmBlockReportResponse(
        days,
        start.getVdot(), end.getVdot(),
        start.getThresholdPaceSec(), end.getThresholdPaceSec(),
        start.getSourceDistanceM(), start.getSourceTimeSec(),
        end.getSourceDistanceM(), end.getSourceTimeSec(),
        inBlock.size(),
        totalMinutes(inBlock),
        shareRepository.exists(retestId));
  }

  @Transactional
  public String issueShare(UUID userId, long retestId, NsmSharedReportResponse confirmed) {
    appUserRepository.getRequiredActiveForUpdate(userId);
    NsmRetestLog end = ownedRetest(userId, retestId);
    NsmRetestLog start = previousRetest(end);
    var summary = new NsmSharedReportResponse(
        end.getThresholdPaceSec() - start.getThresholdPaceSec(),
        (int) Math.round((end.getVdot() - start.getVdot()) * 10));
    if (!summary.equals(confirmed)) {
      throw ApiException.conflict("report_changed");
    }
    byte[] random = new byte[32];
    RANDOM.nextBytes(random);
    String token = Base64.getUrlEncoder().withoutPadding().encodeToString(random);
    shareRepository.issue(retestId, digest(token), summary);
    return token;
  }

  @Transactional
  public void revokeShare(UUID userId, long retestId) {
    appUserRepository.getRequiredActiveForUpdate(userId);
    ownedRetest(userId, retestId);
    shareRepository.revoke(retestId);
  }

  @Transactional(readOnly = true)
  public NsmSharedReportResponse sharedReport(String token) {
    if (token == null || !SHARE_TOKEN.matcher(token).matches()) {
      throw ApiException.notFound("report_share_not_found");
    }
    return shareRepository.findActiveByDigest(digest(token))
        .orElseThrow(() -> ApiException.notFound("report_share_not_found"));
  }

  private NsmRetestLog ownedRetest(UUID userId, long retestId) {
    return retestLogRepository.findByIdAndUserId(retestId, userId)
        .orElseThrow(() -> ApiException.notFound("retest_not_found"));
  }

  private NsmRetestLog previousRetest(NsmRetestLog end) {
    return retestLogRepository
        .findTopByUserIdAndCreatedAtLessThanOrderByCreatedAtDesc(end.getUserId(), end.getCreatedAt())
        .orElseThrow(() -> ApiException.notFound("no_previous_retest"));
  }

  private static byte[] digest(String token) {
    try {
      return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }
}
