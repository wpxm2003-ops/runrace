package com.runrace.backend.auth.service;

import com.runrace.backend.auth.repository.WithdrawnAuthUidRepository;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.SupportedLanguages;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.user.service.NicknameGenerator;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 로그인 시 users 프로비저닝(upsert)을 한곳에서 처리한다.
 * Firebase·Kakao 등 인증 경로가 공통으로 사용하며, 신규 사용자에게 생성 시각·고유 닉네임을 부여한다.
 *
 * <p>계정은 로그인 uid(firebase_uid) 하나로만 찾는다. 같은 이메일이라고 다른 방식의 계정에 합치지
 * 않는다 — 예전 자동 병합은 기존 계정 쪽 이메일이 인증됐는지 모른 채 가입 순으로 합쳤다.
 * 이미 합쳐진 계정은 그대로 둔다(그 계정의 firebase_uid로 계속 로그인된다).
 */
@Service
@RequiredArgsConstructor
public class UserProvisioningService {
  private static final Logger log = LoggerFactory.getLogger(UserProvisioningService.class);
  /** 고유 닉네임 생성 최대 시도 횟수. */
  private static final int MAX_NICKNAME_ATTEMPTS = 10;

  /** 같은 이메일 다른 방식 계정 안내에서 살펴볼 활성 계정 수 상한(방식 목록만 뽑으므로 넉넉하면 된다). */
  private static final int SAME_EMAIL_LOOKUP_LIMIT = 20;

  private final AppUserRepository appUserRepository;
  private final UserInsertTx userInsertTx;
  private final WithdrawnAuthUidRepository withdrawnAuthUidRepository;

  /**
   * 로그인 한 번의 신원 정보.
   *
   * @param emailVerified 들어온 이메일이 로그인 제공자에서 인증됐는지(Firebase email_verified,
   *     카카오 is_email_verified). 인증되지 않은 이메일은 저장하지 않는다.
   * @param authTime 이 로그인이 실제로 인증된 시각(Firebase auth_time). 탈퇴 뒤 남은 세션과
   *     탈퇴 뒤 새로 한 로그인을 가른다. 모르면 null — 차단 기록이 있으면 거부 쪽으로 본다.
   * @param createNewAccount 사용자가 안내 창에서 "새 계정으로 시작"을 고른 재요청이면 true —
   *     같은 이메일의 다른 방식 계정이 있어도 새 계정을 만든다.
   */
  public record LoginIdentity(
      String firebaseUid,
      String email,
      String displayName,
      String provider,
      boolean emailVerified,
      Instant authTime,
      boolean createNewAccount) {}

  /**
   * firebaseUid 기준으로 사용자를 upsert한다. 신규면 생성 시각·언어·고유 닉네임을 부여한다.
   * (변경 없는 기존 사용자는 Hibernate dirty-checking이 UPDATE를 생략한다.)
   *
   * <p>같은 이메일이라고 계정을 합치지 않는다. 이 uid의 계정이 없고 같은 인증 이메일의 활성 계정이
   * 다른 로그인 방식으로 있으면 계정을 만들지 않고 {@link AccountExistsOtherProviderException}(409)을
   * 던진다. 사용자가 "새 계정으로 시작"을 고르면 {@code createNewAccount}로 다시 와서 새 계정이 생긴다.
   *
   * @param langHint 최초 가입 시 추정 언어(Accept-Language). 기존 사용자에게는 영향 없음.
   * @throws ApiException 401 account_withdrawn — 탈퇴한 uid의, 탈퇴 전에 인증된 세션이면
   */
  @Transactional
  public AppUser upsert(LoginIdentity login, String langHint) {
    // 이미 있는 uid면 프로필만 갱신
    AppUser existing = appUserRepository.findByFirebaseUidForUpdate(login.firebaseUid()).orElse(null);
    if (existing != null) {
      return updateExistingProfile(existing, login);
    }

    rejectIfWithdrawnSession(login);

    // 인증되지 않은 이메일은 남의 이메일일 수 있어 저장하지 않고, 안내 대상도 아니다.
    String email = verifiedEmailOrNull(login);
    if (email != null && !login.createNewAccount()) {
      List<String> others = otherProviders(email, login.provider());
      if (!others.isEmpty()) {
        log.info("Login [{}] blocked: same email exists with other provider {}", login.firebaseUid(), others);
        throw new AccountExistsOtherProviderException(others);
      }
    }

    // 신규 가입
    String lang = SupportedLanguages.normalizeOrDefault(langHint);
    return createNewUser(login.firebaseUid(), email, login.displayName(), login.provider(), lang);
  }

  /**
   * 이 uid의 행이 이미 있을 때만 프로필을 갱신해 돌려준다. 없으면 아무것도 만들지 않고 empty.
   *
   * <p>Firebase 로그인 경로가 "기존 사용자면 바로 끝, 신규면 토큰을 한 번 더 검증한 뒤
   * {@link #upsert}"로 나누려고 쓴다. 기존 사용자 비용은 {@link #upsert}와 같다(잠금 조회 1회).
   */
  @Transactional
  public Optional<AppUser> updateIfPresent(LoginIdentity login) {
    return appUserRepository.findByFirebaseUidForUpdate(login.firebaseUid())
        .map(existing -> updateExistingProfile(existing, login));
  }

  /**
   * 탈퇴한 uid로 들어온 신규 가입을 막는다. 탈퇴하면 firebase_uid가 바뀌어 남은 토큰이 어느 행에도
   * 걸리지 않으므로, 탈퇴 트랜잭션이 함께 남긴 차단 기록을 본다. Firebase 계정 삭제가 실패해도
   * 이 기록은 이미 커밋돼 있다.
   *
   * <p>탈퇴 뒤에 새로 인증한 로그인(auth_time이 탈퇴 시각 이후)은 통과시킨다 — 같은 카카오 계정으로
   * 다시 가입하거나, Firebase 계정 삭제가 실패해 같은 uid로 돌아온 경우다. 탈퇴 전에 받은 세션은
   * 토큰을 갱신해도 auth_time이 그대로라 여기서 걸린다.
   */
  private void rejectIfWithdrawnSession(LoginIdentity login) {
    Optional<OffsetDateTime> withdrawnAt = withdrawnAuthUidRepository.findWithdrawnAt(login.firebaseUid());
    if (withdrawnAt.isEmpty()) return;
    Instant authTime = login.authTime();
    if (authTime != null && authTime.isAfter(withdrawnAt.get().toInstant())) return;
    log.info("Rejected provisioning for withdrawn uid [{}]", login.firebaseUid());
    throw ApiException.unauthorized("account_withdrawn");
  }

  /** 기존 사용자 프로필 갱신 — 실제 변경이 없으면 저장하지 않고 그대로 반환한다. */
  private AppUser updateExistingProfile(AppUser existing, LoginIdentity login) {
    // 비어 들어온 값으로 기존 값을 덮지 않는다.
    // (예: 카카오 사용자는 Firebase 커스텀 토큰으로 인증돼 토큰에 name·email 클레임이 없어
    //  null이 넘어오는데, 이때 기존 이름/이메일을 지우면 안 된다.)
    String nextName = nonBlankOr(login.displayName(), existing.getDisplayName());
    String nextEmail = nextEmail(existing.getEmail(), login);
    String nextProvider = resolveProvider(login.provider(), existing.getProvider());

    // 변경이 있을 때만 dirty — 동일 프로필 재방문은 SELECT만으로 끝낸다.
    boolean changed = !Objects.equals(existing.getEmail(), nextEmail)
        || !Objects.equals(existing.getDisplayName(), nextName)
        || !Objects.equals(existing.getProvider(), nextProvider);
    if (!changed) return existing;

    existing.updateProfile(login.firebaseUid(), nextEmail, nextName, nextProvider);
    return appUserRepository.save(existing);
  }

  /**
   * 기존 계정에 저장할 이메일. 이메일이 왔는데 인증되지 않았으면 저장된 이메일을 지운다(그 이메일을
   * 이 계정 주인이 가졌다고 볼 근거가 없다). 이메일이 아예 안 왔으면(카카오 커스텀 토큰 등) 그대로 둔다.
   */
  private static String nextEmail(String current, LoginIdentity login) {
    if (isBlank(login.email())) return current;
    return login.emailVerified() ? login.email() : null;
  }

  private static String verifiedEmailOrNull(LoginIdentity login) {
    return (!isBlank(login.email()) && login.emailVerified()) ? login.email() : null;
  }

  /** 같은 이메일 활성 계정들의 로그인 방식 중 들어온 방식과 다른 것(정규화·중복 제거, 가입 순). */
  private List<String> otherProviders(String email, String incomingProvider) {
    String incoming = normalizeProvider(incomingProvider);
    Set<String> providers = new LinkedHashSet<>();
    for (AppUser user : appUserRepository.findActiveByEmailOldestFirst(
        email, PageRequest.ofSize(SAME_EMAIL_LOOKUP_LIMIT))) {
      String provider = normalizeProvider(user.getProvider());
      if (provider != null && !provider.equals(incoming)) providers.add(provider);
    }
    return new ArrayList<>(providers);
  }

  /**
   * 저장된 provider 값을 안내용 이름으로 바꾼다. Firebase sign_in_provider는 "google.com"처럼
   * 도메인 꼴이라 ".com"을 뗀다. 비었거나 일반 래퍼("custom")면 방식을 알 수 없어 null.
   */
  static String normalizeProvider(String provider) {
    if (isBlank(provider) || "custom".equals(provider)) return null;
    String p = provider.trim().toLowerCase(Locale.ROOT);
    return p.endsWith(".com") ? p.substring(0, p.length() - 4) : p;
  }

  /**
   * 신규 사용자 생성 — 닉네임 유니크 충돌·동시 가입 경쟁을 안전하게 처리한다.
   * <ul>
   *   <li>빠른 회피: 후보 닉네임이 이미 있으면 INSERT 없이 다음 후보로.</li>
   *   <li>경쟁 방어: 독립 트랜잭션 INSERT가 유니크 위반 나면(동시 가입) 닉네임은 재시도,
   *       같은 firebaseUid가 이미 생성됐으면 그 행을 회수한다.</li>
   * </ul>
   */
  private AppUser createNewUser(
      String firebaseUid, String email, String displayName, String provider, String lang) {
    for (int i = 0; i < MAX_NICKNAME_ATTEMPTS; i++) {
      String nickname = NicknameGenerator.generate(lang);
      if (appUserRepository.existsByNicknameAndWithdrawnAtIsNull(nickname)) continue; // 빠른 회피

      AppUser candidate = AppUser.builder()
          .firebaseUid(firebaseUid)
          .email(email)
          .displayName(displayName)
          .provider(provider)
          .createdAt(OffsetDateTime.now())
          .langCd(lang)
          .nickname(nickname)
          .build();
      try {
        return userInsertTx.insert(candidate);
      } catch (DataIntegrityViolationException e) {
        // 동시 가입으로 같은 firebaseUid 행이 이미 생성됐으면 그 행을 사용(경쟁에서 진 경우)
        AppUser raced = appUserRepository.findByFirebaseUidForUpdate(firebaseUid).orElse(null);
        if (raced != null) return raced;
        // 닉네임 경쟁에서 진 경우 → 다음 후보로 재시도
      }
    }
    throw ApiException.conflict("nickname_unavailable");
  }

  /** 새 값이 비어있으면(null/blank) 기존 값을 유지한다. */
  private static String nonBlankOr(String incoming, String current) {
    return isBlank(incoming) ? current : incoming;
  }

  private static boolean isBlank(String value) {
    return value == null || value.isBlank();
  }

  /**
   * provider를 갱신하되, 들어온 값이 비었거나 일반 래퍼("custom")면 기존 값을 유지한다.
   * (카카오는 Firebase 커스텀 토큰으로 인증돼 sign_in_provider가 "custom"으로 넘어오므로
   *  이미 저장된 "kakao"를 덮어쓰지 않게 한다.)
   */
  private static String resolveProvider(String incoming, String current) {
    if (current == null || current.isBlank()) return incoming;
    if (incoming == null || incoming.isBlank() || "custom".equals(incoming)) return current;
    return incoming;
  }
}
