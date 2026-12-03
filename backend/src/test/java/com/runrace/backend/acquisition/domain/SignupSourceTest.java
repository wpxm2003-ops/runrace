package com.runrace.backend.acquisition.domain;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class SignupSourceTest {

  @Test
  void sourceAndMediumAreTrimmedAndLowercasedButCampaignKeepsCase() {
    SignupSource s = SignupSource.of("  Blind ", "Community", "Launch_2026-12", null);

    assertEquals("blind", s.source());
    assertEquals("community", s.medium());
    assertEquals("Launch_2026-12", s.campaign());
    assertNull(s.referrerDomain());
    assertFalse(s.isDirect());
  }

  /** 앱 내부 링크 출처(대결 초대)도 같은 칸에 담긴다. */
  @Test
  void inviteSourceKeepsColonInCampaign() {
    SignupSource s = SignupSource.of("invite", null, "race:123", null);

    assertEquals("invite", s.source());
    assertEquals("race:123", s.campaign());
  }

  @Test
  void blankAndControlOnlyValuesBecomeNullAndDirect() {
    SignupSource s = SignupSource.of("   ", "\u0000​", "", null);

    assertNull(s.source());
    assertNull(s.medium());
    assertNull(s.campaign());
    assertTrue(s.isDirect());
  }

  @Test
  void controlCharactersAreRemoved() {
    assertEquals("dcinside", SignupSource.of("dc\u0007inside\n", null, null, null).source());
  }

  @Test
  void longValuesAreCutWithoutSplittingSurrogatePairs() {
    String emoji = "🏃"; // 🏃 — 서로게이트 쌍 2자
    String campaign = "a".repeat(SignupSource.CAMPAIGN_MAX - 1) + emoji;

    String cut = SignupSource.of(null, null, campaign, null).campaign();

    assertEquals("a".repeat(SignupSource.CAMPAIGN_MAX - 1), cut);
    assertEquals(100, SignupSource.of("b".repeat(300), null, null, null).source().length());
  }

  @Test
  void referrerDomainIsNormalizedHostname() {
    assertEquals("m.blog.naver.com", SignupSource.of(null, null, null, "M.Blog.Naver.com").referrerDomain());
    assertEquals("google.com", SignupSource.of(null, null, null, "www.google.com.").referrerDomain());
    assertEquals("xn--9n2bp8q.com", SignupSource.of(null, null, null, "xn--9n2bp8q.com").referrerDomain());
    // 안드로이드 앱 referrer(android-app://패키지)는 패키지 이름이 호스트로 온다
    assertEquals("com.google.android.gm", SignupSource.of(null, null, null, "com.google.android.gm").referrerDomain());
  }

  /** 전체 주소·경로·검색어가 들어오면 저장하지 않는다(도메인만 받는다). */
  @Test
  void referrerThatIsNotAHostnameIsDropped() {
    assertNull(SignupSource.of(null, null, null, "https://google.com/search?q=runrace").referrerDomain());
    assertNull(SignupSource.of(null, null, null, "google.com/path").referrerDomain());
    assertNull(SignupSource.of(null, null, null, "한글.com").referrerDomain());
    assertNull(SignupSource.of(null, null, null, "-bad-.com").referrerDomain());
    assertNull(SignupSource.of(null, null, null, "a".repeat(300) + ".com").referrerDomain());
    assertTrue(SignupSource.of(null, null, null, "https://x.com/").isDirect());
  }
}
