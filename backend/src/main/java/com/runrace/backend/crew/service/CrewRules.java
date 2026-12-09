package com.runrace.backend.crew.service;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.ForbiddenTextChars;
import com.runrace.backend.common.KstTime;
import com.runrace.backend.crew.repository.CrewJoinRequestRepository;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Set;
import java.util.UUID;

/**
 * 크루 서비스들이 함께 쓰는 규칙값과 판정. 생성·수정(CrewService), 신청(CrewApplicationService),
 * 조회(CrewQueryService·CrewInsightsReader)가 같은 값을 각자 복사하면 한쪽만 바뀌어 어긋난다.
 * 크루 밖에서는 월간 보드 경계({@link #monthStartKst(Instant)})만 쓴다(운동 성과의 크루 순위).
 */
public final class CrewRules {
  private CrewRules() {}

  /** 크루 프로필 이미지 최대 장수. */
  static final int PROFILE_IMAGE_MAX = 4;

  /** 거절된 크루에 다시 신청할 수 있기까지의 시간. */
  static final int APPLY_COOLDOWN_HOURS = 24;

  /** 시도 지역 코드 — 발견 목록 필터·크루 프로필의 유효값 화이트리스트. ETC=기타(백필 sentinel), ONLINE=온라인/전국. */
  static final Set<String> VALID_REGIONS = Set.of(
      "SEOUL", "BUSAN", "DAEGU", "INCHEON", "GWANGJU", "DAEJEON", "ULSAN", "SEJONG",
      "GYEONGGI_SOUTH", "GYEONGGI_NORTH", "GANGWON", "CHUNGBUK", "CHUNGNAM", "JEONBUK", "JEONNAM",
      "GYEONGBUK", "GYEONGNAM", "JEJU", "ONLINE", "ETC");

  /** 이 크루에서 최근 {@link #APPLY_COOLDOWN_HOURS}시간 안에 거절당했는지. */
  static boolean isInCooldown(CrewJoinRequestRepository repository, long crewId, UUID userId) {
    OffsetDateTime threshold = OffsetDateTime.now().minusHours(APPLY_COOLDOWN_HOURS);
    return repository.findLastRejectedAt(crewId, userId)
        .map(last -> last.isAfter(threshold))
        .orElse(false);
  }

  /**
   * 공통 선택 텍스트 검증 — trim 후 빈 문자열은 null(미입력)로, 길이·금지문자 위반은 400.
   * notice·intro·meetup 필드·신청 한마디·거절 사유가 전부 이 형태(선택, 짧은 자유텍스트)라 공유한다.
   */
  static String validateBoundedText(String raw, int maxLen, String errorCode) {
    if (raw == null) return null;
    String text = raw.trim();
    if (text.isEmpty()) return null;
    if (text.length() > maxLen || ForbiddenTextChars.containsForbidden(text)) {
      throw ApiException.badRequest(errorCode);
    }
    return text;
  }

  /** 지금 기준 {@link #monthStartKst(Instant)}. */
  static OffsetDateTime monthStartKst() {
    return monthStartKst(Instant.now());
  }

  /**
   * 월간 보드 경계의 단일 기준 — 기존 운동일 집계와 동일하게 {@code now}가 속한 달 1일 00:00 KST.
   * 크루 성과(AchievementService)도 이 경계를 써야 크루 월간 보드와 순위가 맞는다.
   */
  public static OffsetDateTime monthStartKst(Instant now) {
    return now.atZone(KstTime.ZONE).toLocalDate()
        .withDayOfMonth(1).atStartOfDay(KstTime.ZONE).toOffsetDateTime();
  }
}
