package com.runrace.backend.auth.service;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.runrace.backend.common.ApiException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 카카오 "보류 중 가입" 토큰. 카카오 인가 코드는 한 번만 쓸 수 있어서, 같은 이메일 안내(409) 뒤
 * 사용자가 "새 계정으로 시작"을 고르면 코드 대신 이 토큰으로 가입을 이어간다.
 *
 * <ul>
 *   <li>토큰은 의미 없는 난수(256비트)다. 개인정보를 담지 않는다 — 가입에 필요한 값(카카오 uid·인증된
 *       이메일·표시 이름)은 서버 메모리에만 두고, 키도 토큰 원문이 아니라 SHA-256 해시로 둔다.</li>
 *   <li>짧게 유효하다(10분). 한 번 꺼내면 지워져 다시 쓸 수 없다(동시 요청도 하나만 성공).</li>
 *   <li>모르는 토큰(위조·만료·사용됨)은 모두 같은 400 pending_signup_invalid.</li>
 * </ul>
 *
 * <p>메모리 저장이라 서버가 재시작하면 보류 중인 가입은 사라진다 — 사용자는 카카오 로그인을 다시
 * 하면 된다. 단일 인스턴스 전제(다른 스케줄러·캐시와 같음).
 */
@Component
public class KakaoPendingSignupStore {
  static final Duration TTL = Duration.ofMinutes(10);
  private static final int MAX_PENDING = 10_000;
  private static final int TOKEN_BYTES = 32;
  /** base64url(32바이트, 패딩 없음) = 43자. 형식이 다르면 해시도 하지 않고 거절한다. */
  private static final Pattern TOKEN_FORMAT = Pattern.compile("^[A-Za-z0-9_-]{43}$");

  /** 보류 중 가입 내용 — 새 계정을 만들 때만 쓴다. email은 카카오에서 인증된 것만 들어온다. */
  public record PendingKakaoSignup(String firebaseUid, String email, String displayName) {}

  private record Entry(PendingKakaoSignup signup, Instant expiresAt) {}

  private final SecureRandom random = new SecureRandom();
  private final Clock clock;
  private final Cache<String, Entry> pending;

  @Autowired
  public KakaoPendingSignupStore() {
    this(Clock.systemUTC());
  }

  KakaoPendingSignupStore(Clock clock) {
    this.clock = clock;
    // 만료 판정은 expiresAt으로 하고, 캐시 자체 만료는 메모리 정리용이다(조금 넉넉히).
    this.pending = Caffeine.newBuilder()
        .expireAfterWrite(TTL.plusMinutes(1))
        .maximumSize(MAX_PENDING)
        .build();
  }

  /** 보류 가입을 저장하고 클라이언트에 줄 토큰을 돌려준다. */
  public String issue(PendingKakaoSignup signup) {
    byte[] bytes = new byte[TOKEN_BYTES];
    random.nextBytes(bytes);
    String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    pending.put(hash(token), new Entry(signup, clock.instant().plus(TTL)));
    return token;
  }

  /** 토큰을 한 번만 꺼낸다. 없거나 만료됐으면 400 pending_signup_invalid. */
  public PendingKakaoSignup consume(String token) {
    Entry entry = remove(token);
    if (entry == null || !clock.instant().isBefore(entry.expiresAt())) {
      throw ApiException.badRequest("pending_signup_invalid");
    }
    return entry.signup();
  }

  /** 사용자가 "원래 방법으로 로그인"을 고르면 보류 가입을 버린다. 모르는 토큰이어도 조용히 끝낸다. */
  public void discard(String token) {
    remove(token);
  }

  private Entry remove(String token) {
    if (token == null || !TOKEN_FORMAT.matcher(token).matches()) return null;
    return pending.asMap().remove(hash(token));
  }

  private static String hash(String token) {
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(digest.digest(token.getBytes(StandardCharsets.US_ASCII)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }
}
