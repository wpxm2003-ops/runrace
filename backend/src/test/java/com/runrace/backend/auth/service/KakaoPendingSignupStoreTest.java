package com.runrace.backend.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.runrace.backend.auth.service.KakaoPendingSignupStore.PendingKakaoSignup;
import com.runrace.backend.common.ApiException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

/** 카카오 보류 가입 토큰 — 만료, 재사용 불가, 위조 거부, 토큰에 개인정보 없음. */
class KakaoPendingSignupStoreTest {

  private static final PendingKakaoSignup SIGNUP =
      new PendingKakaoSignup("kakao:42", "runner@example.com", "러너");

  /** 테스트가 시각을 옮길 수 있는 시계. */
  private static final class MutableClock extends Clock {
    private Instant now = Instant.parse("2026-12-09T00:00:00Z");

    void advance(Duration d) {
      now = now.plus(d);
    }

    @Override public ZoneId getZone() {
      return ZoneOffset.UTC;
    }

    @Override public Clock withZone(ZoneId zone) {
      return this;
    }

    @Override public Instant instant() {
      return now;
    }
  }

  private final MutableClock clock = new MutableClock();
  private final KakaoPendingSignupStore store = new KakaoPendingSignupStore(clock);

  private static void assertInvalid(Runnable action) {
    ApiException ex = assertThrows(ApiException.class, action::run);
    assertEquals("pending_signup_invalid", ex.code());
    assertEquals(400, ex.status().value());
  }

  @Test
  void issuedTokenIsConsumedOnce() {
    String token = store.issue(SIGNUP);

    assertEquals(SIGNUP, store.consume(token));
    // 한 번 쓰면 끝 — 같은 토큰으로 계정을 또 만들 수 없다.
    assertInvalid(() -> store.consume(token));
  }

  @Test
  void expiredTokenIsRejected() {
    String token = store.issue(SIGNUP);
    clock.advance(KakaoPendingSignupStore.TTL);

    assertInvalid(() -> store.consume(token));
  }

  @Test
  void tokenIsValidJustBeforeExpiry() {
    String token = store.issue(SIGNUP);
    clock.advance(KakaoPendingSignupStore.TTL.minusSeconds(1));

    assertEquals(SIGNUP, store.consume(token));
  }

  /** 모양만 맞춘 토큰·형식이 다른 값·빈 값 모두 같은 거절. */
  @Test
  void forgedOrMalformedTokensAreRejected() {
    store.issue(SIGNUP);

    assertInvalid(() -> store.consume("A".repeat(43)));
    assertInvalid(() -> store.consume("kakao:42"));
    assertInvalid(() -> store.consume(""));
    assertInvalid(() -> store.consume(null));
  }

  @Test
  void discardedTokenCannotBeUsed() {
    String token = store.issue(SIGNUP);

    store.discard(token);
    store.discard("garbage"); // 모르는 토큰도 조용히 끝난다

    assertInvalid(() -> store.consume(token));
  }

  /** 토큰은 의미 없는 난수다 — uid·이메일·이름을 담지 않고, 매번 다르다. */
  @Test
  void tokenCarriesNoPersonalData() {
    String a = store.issue(SIGNUP);
    String b = store.issue(SIGNUP);

    assertNotEquals(a, b);
    assertEquals(43, a.length());
    for (String part : new String[] {"kakao", "42", "runner", "example"}) {
      assertFalse(a.contains(part), part);
    }
  }
}
