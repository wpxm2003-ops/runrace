package com.runrace.backend.share;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.service.ChallengeQueryService;
import com.runrace.backend.challenge.service.ChallengeService;
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.util.LinkedMultiValueMap;

class SharePageControllerTest {
  private static final String INVITER = "3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b";

  private final ChallengeQueryService queryService = mock(ChallengeQueryService.class);

  private SharePageController controller() {
    SharePageController controller = new SharePageController(queryService);
    ReflectionTestUtils.setField(controller, "appUrl", "https://runrace.co.kr");
    Challenge challenge = Challenge.builder()
        .id(7L)
        .title("<1:1> 주말 대결")
        .goalKm(BigDecimal.valueOf(5))
        .maxMembers(2)
        .build();
    when(queryService.getDetail(Optional.empty(), 7L)).thenReturn(new ChallengeService.ChallengeDetailView(
        challenge, List.of(), null, false, false, false, false, 1, Set.of(), null, true));
    return controller;
  }

  /** 대결 초대 링크면 실제 페이지로 갈 때 보낸 사람을 이어 붙이고, og:url은 레이스 주소 그대로 둔다. */
  @Test
  void forwardsInviterToRacePage() {
    var params = new LinkedMultiValueMap<String, String>();
    params.add("inv", INVITER.toUpperCase());
    String html = controller().challengeShare(7L, params).getBody();

    assertTrue(html.contains("content=\"0;url=https://runrace.co.kr/challenges/7?inv=" + INVITER + "\""));
    assertTrue(html.contains("<a href=\"https://runrace.co.kr/challenges/7?inv=" + INVITER + "\">"));
    assertTrue(html.contains("og:url\" content=\"https://runrace.co.kr/challenges/7\""));
    // 제목은 이스케이프된다(기존 동작).
    assertTrue(html.contains("&lt;1:1&gt; 주말 대결"));
  }

  @Test
  void dropsMalformedInviter() {
    var params = new LinkedMultiValueMap<String, String>();
    params.add("inv", "\"><script>alert(1)</script>");
    params.add("lang", "unknown");
    params.add("return", "https://example.org");
    String html = controller().challengeShare(7L, params).getBody();

    assertFalse(html.contains("inv="));
    assertFalse(html.contains("<script>"));
    assertTrue(html.contains("content=\"0;url=https://runrace.co.kr/challenges/7\""));
  }

  @Test
  void inviteQueryAcceptsOnlyCanonicalUuid() {
    var params = new LinkedMultiValueMap<String, String>();
    assertEquals("", SharePageController.landingQuery(params));
    params.set("inv", "1-1-1-1-1");
    assertEquals("", SharePageController.landingQuery(params));
    params.set("inv", " " + INVITER + " ");
    assertEquals("?inv=" + INVITER, SharePageController.landingQuery(params));
  }

  @Test
  void forwardsLanguageAndEncodedUtmToBothLandingLinks() {
    var params = new LinkedMultiValueMap<String, String>();
    params.add("inv", INVITER);
    params.add("lang", "ja");
    params.add("utm_campaign", "weekend + & \"");
    String html = controller().challengeShare(7L, params).getBody();

    String target = "https://runrace.co.kr/challenges/7?inv=" + INVITER
        + "&amp;lang=ja&amp;utm_campaign=weekend%20%2B%20%26%20%22";
    assertTrue(html.contains("content=\"0;url=" + target + "\""));
    assertTrue(html.contains("<a href=\"" + target + "\">"));
    assertTrue(html.contains("og:url\" content=\"https://runrace.co.kr/challenges/7\""));
  }
}
