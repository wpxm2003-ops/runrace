package com.runrace.backend.invite.service;

import com.runrace.backend.invite.repository.RaceInviteRepository;
import com.runrace.backend.invite.repository.RaceInviteRepository.Totals;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/**
 * 대결 초대(데려온 사람) 기록.
 *
 * <p>보상이 없어 다계정 악용 동기는 작지만, 숫자가 부풀지 않게 다음을 거른다.
 * <ul>
 *   <li>자기 자신 초대 — 자기 링크를 눌러 가입한 경우는 없지만(이미 계정이 있다) 값은 클라이언트가
 *       보내므로 서버에서 막는다
 *   <li>중복 — 초대받은 사람당 처음 한 번만(두 번째 링크·재전송·동시 요청 모두)
 *   <li>기존 회원 — 가입 24시간 안의 계정만(가입 경로와 같은 경계)
 *   <li>없는·탈퇴한 초대자, 잘못된 형식의 초대자 값
 * </ul>
 */
@Service
@RequiredArgsConstructor
public class RaceInviteService {
  /** 가입 경로 보고와 같은 경계. 로그인 직후 못 보내면 다음 실행 때 보낸다. */
  static final Duration REPORT_WINDOW = Duration.ofHours(24);

  private final RaceInviteRepository repository;

  /**
   * @param rawInviterId 링크에 붙어 온 초대자 값(users.id 문자열). 믿지 않는다
   * @return 이번 요청으로 저장했으면 true
   */
  public boolean record(UUID inviteeId, String rawInviterId, Long challengeId) {
    return record(inviteeId, rawInviterId, challengeId, Instant.now());
  }

  boolean record(UUID inviteeId, String rawInviterId, Long challengeId, Instant now) {
    UUID inviterId = parseUuid(rawInviterId);
    if (inviterId == null || inviterId.equals(inviteeId)) return false;
    Long challenge = challengeId != null && challengeId > 0 ? challengeId : null;
    OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
    return repository.recordIfFirst(inviteeId, inviterId, challenge, at, at.minus(REPORT_WINDOW));
  }

  /** 이 사람이 데려온 친구 수(탈퇴한 사람 제외). */
  public long invitedCount(UUID inviterId) {
    return repository.countByInviter(inviterId);
  }

  public Totals totals(List<String> excludedNames) {
    return repository.totals(excludedNames);
  }

  static UUID parseUuid(String raw) {
    if (raw == null) return null;
    String value = raw.strip();
    // UUID.fromString은 "1-1-1-1-1" 같은 짧은 형식도 받아 준다 — 표준 36자만 받는다.
    if (value.length() != 36) return null;
    try {
      return UUID.fromString(value);
    } catch (IllegalArgumentException e) {
      return null;
    }
  }
}
