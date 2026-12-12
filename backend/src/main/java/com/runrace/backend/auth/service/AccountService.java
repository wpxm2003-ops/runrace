package com.runrace.backend.auth.service;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.runrace.backend.auth.dto.LiveProgressSettingResponse;
import com.runrace.backend.auth.service.AccountWithdrawalTx.WithdrawalCleanup;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.DistanceUnit;
import com.runrace.backend.common.SupportedLanguages;
import com.runrace.backend.common.TextValidation;
import com.runrace.backend.config.CacheConfig;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.domain.ActivityTargetType;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.push.repository.DeviceTokenRepository;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import java.util.UUID;
import java.time.ZoneId;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 내 계정 관련 읽기/쓰기(본인 조회, 닉네임 변경, 탈퇴). */
@Service
@RequiredArgsConstructor
public class AccountService {
  private static final Logger log = LoggerFactory.getLogger(AccountService.class);
  private static final int NICKNAME_MAX_LEN = 20;

  private final AppUserRepository appUserRepository;
  private final CacheManager cacheManager;
  private final AccountWithdrawalTx accountWithdrawalTx;
  private final ImageUploadService imageUploadService;
  private final DeviceTokenRepository deviceTokenRepository;
  private final ActivityHistoryService activityHistoryService;
  private final ChallengeMemberRepository challengeMemberRepository;

  @Transactional(readOnly = true)
  public AppUser getUser(UUID userId) {
    return appUserRepository.getRequired(userId);
  }

  @Transactional
  public AppUser updateNickname(UUID userId, String rawNickname) {
    String trimmed = TextValidation.requireCleanText(rawNickname, NICKNAME_MAX_LEN, false, "nickname");
    AppUser user = appUserRepository.getRequiredActiveForUpdate(userId);
    if (!trimmed.equals(user.getNickname()) && appUserRepository.existsByNicknameAndWithdrawnAtIsNull(trimmed)) {
      throw ApiException.badRequest("nickname_taken");
    }
    user.changeNickname(trimmed);
    try {
      return appUserRepository.saveAndFlush(user);
    } catch (org.springframework.dao.DataIntegrityViolationException e) {
      // 동시 변경으로 유니크 위반 — 깔끔한 4xx로 변환(500/에러로그 방지)
      throw ApiException.badRequest("nickname_taken");
    }
  }

  /** 푸시 알림 수신 선호 조회. */
  @Transactional(readOnly = true)
  public boolean isPushEnabled(UUID userId) {
    return appUserRepository.findPushEnabledById(userId).orElse(true);
  }

  /** 푸시 수신 가능한 단말(디바이스 토큰)이 등록돼 있는지 — 없으면 토글 자체가 불가. */
  @Transactional(readOnly = true)
  public boolean hasDeviceToken(UUID userId) {
    return deviceTokenRepository.existsByUserId(userId);
  }

  /** 푸시 알림 수신 선호 변경(내정보 토글). */
  @Transactional
  public void updatePushEnabled(UUID userId, boolean enabled) {
    AppUser user = appUserRepository.getRequiredActiveForUpdate(userId);
    boolean changed = user.isPushEnabled() != enabled;
    user.changePushEnabled(enabled);
    appUserRepository.save(user);
    if (changed) {
      activityHistoryService.recordSelf(
          userId,
          enabled ? ActivityAction.PUSH_ENABLED : ActivityAction.PUSH_DISABLED,
          ActivityTargetType.NOTIFICATION_SETTING,
          userId);
    }
  }

  /** 실시간 진행률 공유 설정 조회(공개 레이스·크루 레이스 각각). */
  @Transactional(readOnly = true)
  public LiveProgressSettingResponse getLiveProgressSetting(UUID userId) {
    AppUser user = appUserRepository.getRequired(userId);
    return new LiveProgressSettingResponse(user.isLivePublicOptIn(), user.isLiveCrewEnabled());
  }

  /**
   * 실시간 진행률 공유 설정 변경(내정보 토글). 요청에 담긴 축만 바꾼다 — 토글 하나를 눌렀을 때
   * 다른 축을 함께 덮어쓰지 않는다.
   *
   * <p>끄는 축은 이미 반영된 라이브 값을 같은 트랜잭션에서 즉시 지운다. 플래그만 뒤집으면
   * 조회 경로는 그 값을 계속 신선하다고 보므로, 공유를 껐는데도 신선도 윈도(15분) 동안
   * 계속 보인다.
   */
  @Transactional
  public void updateLiveProgressSetting(
      UUID userId, Boolean publicEnabled, Boolean crewEnabled) {
    AppUser user = appUserRepository.getRequiredActiveForUpdate(userId);
    if (publicEnabled != null) {
      user.changeLivePublicOptIn(publicEnabled);
    }
    if (crewEnabled != null) {
      user.changeLiveCrewEnabled(crewEnabled);
    }
    appUserRepository.save(user);
    if (Boolean.FALSE.equals(publicEnabled)) {
      challengeMemberRepository.clearLiveProgressForUserPublicRaces(userId);
    }
    if (Boolean.FALSE.equals(crewEnabled)) {
      challengeMemberRepository.clearLiveProgressForUserCrewRaces(userId);
    }
  }

  /** 주력 언어 선호값 변경 — 푸시 알림 언어에 사용된다. */
  @Transactional
  public AppUser updateLanguage(UUID userId, String langCd) {
    if (!SupportedLanguages.isSupported(langCd)) {
      throw ApiException.badRequest("invalid_lang_cd");
    }
    AppUser user = appUserRepository.getRequiredActiveForUpdate(userId);
    user.changeLangCd(langCd);
    return appUserRepository.save(user);
  }

  /** 앱의 현재 언어·기기 IANA 시간대·거리 단위를 한 번에 동기화한다. null 값은 기존 설정을 유지한다. */
  @Transactional
  public AppUser updatePreferences(UUID userId, String langCd, String timeZone, String distanceUnit) {
    if (langCd != null && !SupportedLanguages.isSupported(langCd)) {
      throw ApiException.badRequest("invalid_lang_cd");
    }
    if (timeZone != null && !ZoneId.getAvailableZoneIds().contains(timeZone)) {
      throw ApiException.badRequest("invalid_time_zone");
    }
    if (distanceUnit != null && DistanceUnit.parse(distanceUnit) == null) {
      throw ApiException.badRequest("invalid_distance_unit");
    }
    AppUser user = appUserRepository.getRequiredActiveForUpdate(userId);
    if (langCd != null) user.changeLangCd(langCd);
    if (timeZone != null) user.changeTimeZone(timeZone);
    if (distanceUnit != null) user.changeDistanceUnit(distanceUnit);
    return appUserRepository.save(user);
  }

  /**
   * 계정 탈퇴 — 개인정보를 익명화하되 레이스 정합성을 위해 행은 보존한다(하드 삭제 아님).
   * DB 익명화는 트랜잭션 안에서 원자적으로 처리하고, 외부 I/O(S3·Firebase)는 커밋 이후 best-effort로 수행한다.
   */
  public void deleteAccount(UUID userId) {
    WithdrawalCleanup cleanup = accountWithdrawalTx.anonymize(userId);
    String firebaseUid = cleanup.firebaseUid();

    // 캐시된 인증 주체 즉시 무효화 — 탈퇴 계정이 TTL 동안 통과하지 못하게 한다.
    Cache cache = cacheManager.getCache(CacheConfig.AUTH_PRINCIPALS);
    if (cache != null) {
      cache.evict(firebaseUid);
    }

    // 운동 이미지 S3 정리 — 실패해도 익명화는 유지(best-effort, delete 내부에서 로깅·삼킴).
    imageUploadService.deleteAll(cleanup.imageUrls());

    // 탈퇴 직전에 받은 ID 토큰이 신규 가입으로 빠지는 것은 두 겹으로 막는다: 탈퇴 트랜잭션이 남긴
    // uid 차단 기록(withdrawn_auth_uid, 이미 커밋됨)과 이 삭제(폐기 검증의 USER_NOT_FOUND).
    // 그래서 이 삭제가 실패해도 빈 계정이 다시 생기지 않는다 — 경고만 남긴다.
    try {
      FirebaseAuth.getInstance().deleteUser(firebaseUid);
    } catch (FirebaseAuthException e) {
      log.warn("Firebase 계정 삭제 실패 (code={})", e.getAuthErrorCode());
    } catch (Exception e) {
      log.warn("Firebase 계정 삭제 실패 (type={})", e.getClass().getSimpleName());
    }
  }
}
