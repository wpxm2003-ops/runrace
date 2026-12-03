package com.runrace.backend.share;

import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.service.ChallengeService;
import com.runrace.backend.challenge.service.ChallengeQueryService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.PathPatterns;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.util.HtmlUtils;

/**
 * 카카오톡 등 링크 미리보기용 HTML.
 * 정적 export된 /challenges/{id} 페이지는 빌드 시점 OG가 박히므로,
 * 공유 URL은 이 엔드포인트를 쓰면 항상 최신 레이스 정보가 미리보기에 반영된다.
 */
@RestController
@RequestMapping("/api/share")
@RequiredArgsConstructor
public class SharePageController {

  /** 대결 초대 표시(보낸 사람 users.id). 표준 UUID 형식만 이어 붙인다. */
  private static final Pattern INVITER_ID =
      Pattern.compile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");

  private final ChallengeQueryService challengeQueryService;

  @Value("${runrace.app-url:https://runrace.co.kr}")
  private String appUrl;

  @GetMapping(value = "/challenges/{id:" + PathPatterns.ID + "}", produces = MediaType.TEXT_HTML_VALUE)
  public ResponseEntity<String> challengeShare(
      @PathVariable("id") Long id,
      @RequestParam(value = "inv", required = false) String inviterId) {
    // 공개 상세 조회 — 없는 레이스는 미리보기 대신 404
    ChallengeService.ChallengeDetailView detail;
    try {
      detail = challengeQueryService.getDetail(Optional.empty(), id);
    } catch (ApiException e) {
      if ("challenge_not_found".equals(e.code())) {
        return ResponseEntity.notFound().build();
      }
      throw e;
    }

    // 링크 미리보기용 OG 메타 + 실제 페이지로 즉시 이동시키는 HTML
    return ResponseEntity.ok().contentType(MediaType.TEXT_HTML)
        .body(renderSharePage(id, detail, inviterId));
  }

  /**
   * 대결 초대 링크면 실제 페이지 주소에 보낸 사람을 이어 붙인다(받은 사람이 가입하면 클라이언트가
   * 데려온 사람으로 보고한다). 형식이 아니면 버린다. og:url은 레이스 주소 그대로 둔다.
   */
  static String inviteQuery(String inviterId) {
    if (inviterId == null) return "";
    String value = inviterId.strip();
    return INVITER_ID.matcher(value).matches() ? "?inv=" + value.toLowerCase(Locale.ROOT) : "";
  }

  private String renderSharePage(
      Long id, ChallengeService.ChallengeDetailView detail, String inviterId) {
    Challenge challenge = detail.challenge();
    String title = escape(challenge.getTitle()) + " | RunRace";
    String description =
        "🏃 " + challenge.getGoalKm().stripTrailingZeros().toPlainString()
            + "km · 👥 " + detail.memberCount() + "명";
    String pageUrl = appUrl + "/challenges/" + id;
    String targetUrl = pageUrl + inviteQuery(inviterId);
    String ogImage = appUrl + "/og-image.png";

    return
        """
        <!DOCTYPE html>
        <html lang="ko">
        <head>
          <meta charset="utf-8"/>
          <title>%s</title>
          <meta name="description" content="%s"/>
          <meta property="og:title" content="%s"/>
          <meta property="og:description" content="%s"/>
          <meta property="og:url" content="%s"/>
          <meta property="og:site_name" content="RunRace"/>
          <meta property="og:image" content="%s"/>
          <meta property="og:image:width" content="1200"/>
          <meta property="og:image:height" content="630"/>
          <meta property="og:type" content="website"/>
          <meta name="twitter:card" content="summary_large_image"/>
          <meta http-equiv="refresh" content="0;url=%s"/>
        </head>
        <body>
          <p><a href="%s">RunRace 레이스로 이동</a></p>
        </body>
        </html>
        """
            .formatted(title, description, title, description, pageUrl, ogImage, targetUrl, targetUrl);
  }

  private static String escape(String raw) {
    return HtmlUtils.htmlEscape(raw == null ? "" : raw);
  }
}
