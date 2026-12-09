package com.runrace.backend.user.repository;

import com.runrace.backend.common.SupportedLanguages;
import java.util.Optional;
import java.util.UUID;

/** QueryDSL 기반 커스텀 쿼리. */
public interface AppUserRepositoryCustom {

  /** 푸시 발신 게이트 — 수신자의 알림 수신 선호만 가볍게 조회한다(없으면 empty). */
  Optional<Boolean> findPushEnabledById(UUID id);

  /**
   * 푸시 발신에 필요한 수신자 정보(수신 선호·언어·거리 단위)를 한 번에 읽는다 — 수신자당 조회 1회.
   * 엔티티 전체(닉네임·이메일 등)를 로드하지 않는다. 없는 사용자면 empty.
   */
  Optional<PushRecipient> findPushRecipient(UUID id);

  /** 푸시 수신자 정보. distanceUnit은 users.distance_unit 원값(null이면 km로 렌더). */
  record PushRecipient(boolean pushEnabled, String langCd, String distanceUnit) {
    /** 행이 없을 때의 기본값 — 푸시 허용, 언어는 기본 언어, 단위는 미설정(km). */
    public static final PushRecipient UNKNOWN = new PushRecipient(true, SupportedLanguages.DEFAULT, null);
  }
}
