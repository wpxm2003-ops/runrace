package com.runrace.backend.auth.service;

import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.config.CacheConfig;
import com.runrace.backend.user.domain.AppUser;
import java.util.Map;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class FirebaseUserService {
  private final UserProvisioningService userProvisioningService;

  /**
   * 새 계정을 만들거나(가입) 기존 계정에 새 uid를 붙이기(이메일 병합) 직전에 한 번 더 하는 토큰 검증.
   * 운영 구현은 {@code FirebaseAuth.verifyIdToken(token, true)} — 폐기된 토큰, 삭제·비활성화된
   * Firebase 계정이면 {@link FirebaseAuthException}을 던진다(Firebase 사용자 조회 1회).
   */
  @FunctionalInterface
  public interface NewAccountTokenCheck {
    void verify() throws FirebaseAuthException;
  }

  /**
   * firebaseUid 기준으로 인증 주체를 캐시한다(TTL은 {@link CacheConfig}).
   * 캐시 히트 시 user 프로비저닝(DB upsert 트랜잭션)을 건너뛴다 — 매 요청 DB 부하 제거(H1).
   * 캐시 미스(최초·TTL 만료)에만 upsert가 실행돼 신규 사용자 생성·프로필 갱신을 보장한다.
   *
   * <p>이 uid의 행이 없을 때만 {@code newAccountCheck}를 부른다. 탈퇴하면 firebase_uid가
   * {@code withdrawn:<id>}로 바뀌어, 탈퇴 직전에 받은 ID 토큰(최대 1시간 유효)이 어느 행에도
   * 걸리지 않고 신규 가입으로 빠진다 — 서명 검증만으로는 빈 계정이 새로 생긴다. 탈퇴 때
   * Firebase 계정을 지우므로(AccountService.deleteAccount) 폐기 검증이 USER_NOT_FOUND로 막는다.
   * 기존 사용자(행 있음)는 검증을 건너뛰어 네트워크 비용이 없다.
   */
  @Cacheable(cacheNames = CacheConfig.AUTH_PRINCIPALS, key = "#token.uid")
  public AuthPrincipal upsertAndCreatePrincipal(
      FirebaseToken token, String langHint, NewAccountTokenCheck newAccountCheck)
      throws FirebaseAuthException {
    String provider = extractSignInProvider(token).orElse(null);
    Optional<AppUser> existing = userProvisioningService.updateIfPresent(
        token.getUid(), token.getEmail(), token.getName(), provider);
    AppUser saved;
    if (existing.isPresent()) {
      saved = existing.get();
    } else {
      // 트랜잭션 밖에서 확인한다 — 네트워크 왕복 동안 DB 커넥션을 붙잡지 않는다.
      newAccountCheck.verify();
      saved = userProvisioningService.upsert(
          token.getUid(),
          token.getEmail(),
          token.getName(),
          provider,
          token.isEmailVerified(),
          langHint);
    }
    return new AuthPrincipal(saved.getId(), saved.getFirebaseUid());
  }

  private Optional<String> extractSignInProvider(FirebaseToken token) {
    Object firebaseClaim = token.getClaims().get("firebase");
    if (!(firebaseClaim instanceof Map<?, ?> firebaseMap)) {
      return Optional.empty();
    }
    Object provider = firebaseMap.get("sign_in_provider");
    if (provider == null) {
      return Optional.empty();
    }
    return Optional.of(String.valueOf(provider));
  }
}
