package com.runrace.backend.share;

import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.service.ChallengeQueryService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.PathPatterns;
import com.runrace.backend.common.SupportedLanguages;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.StringJoiner;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.util.HtmlUtils;
import org.springframework.web.util.UriUtils;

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
  private static final List<String> UTM_PARAMS =
      List.of("utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term");

  private record PreviewCopy(String title, String description, String link, String ogLocale) {}

  private static final PreviewCopy LEGACY_COPY =
      new PreviewCopy("RunRace", "🏃 %skm · 👥 %d명", "RunRace 레이스로 이동", "ko_KR");
  private static final Map<String, PreviewCopy> PREVIEW_COPY = Map.of(
      "ko", new PreviewCopy("레이스 초대", "목표 거리 %s km · 참가자 %d명", "RunRace 레이스로 이동", "ko_KR"),
      "en", new PreviewCopy("Race invitation", "Distance goal: %s km · Runners: %d", "Open race in RunRace", "en_US"),
      "es", new PreviewCopy("Invitación a una carrera", "Distancia objetivo: %s km · Participantes: %d",
          "Abrir la carrera en RunRace", "es_ES"),
      "ja", new PreviewCopy("レースへの招待", "目標距離 %s km · 参加者 %d人", "RunRaceのレースを開く", "ja_JP"),
      "zh", new PreviewCopy("赛事邀请", "目标距离 %s 公里 · 参赛人数 %d", "查看 RunRace 赛事", "zh_CN"));

  private final ChallengeQueryService challengeQueryService;

  @Value("${runrace.app-url:https://runrace.co.kr}")
  private String appUrl;

  @GetMapping(value = "/challenges/{id:" + PathPatterns.ID + "}", produces = MediaType.TEXT_HTML_VALUE)
  public ResponseEntity<String> challengeShare(
      @PathVariable("id") Long id,
      @RequestParam MultiValueMap<String, String> params) {
    // 공개 상세 조회 — 없는 레이스는 미리보기 대신 404
    ChallengeQueryService.ChallengeDetailView detail;
    try {
      detail = challengeQueryService.getDetail(Optional.empty(), id);
    } catch (ApiException e) {
      if ("challenge_not_found".equals(e.code())) {
        return ResponseEntity.notFound().build();
      }
      throw e;
    }

    // 링크 미리보기용 OG 메타 + 실제 페이지로 즉시 이동시키는 HTML
    return ResponseEntity.ok().contentType(MediaType.TEXT_HTML).cacheControl(CacheControl.noStore())
        .body(renderSharePage(id, detail, params));
  }

  /** 실제 레이스 상세로 가져갈 초대·언어·유입 정보. */
  static String landingQuery(MultiValueMap<String, String> params) {
    StringJoiner query = new StringJoiner("&", "?", "").setEmptyValue("");
    String inviterId = params.getFirst("inv");
    if (inviterId != null) {
      String value = inviterId.strip();
      if (INVITER_ID.matcher(value).matches()) query.add("inv=" + value.toLowerCase(Locale.ROOT));
    }
    String lang = params.getFirst("lang");
    if (SupportedLanguages.isSupported(lang)) query.add("lang=" + lang);
    for (String key : UTM_PARAMS) {
      String value = params.getFirst(key);
      if (value != null) query.add(key + "=" + UriUtils.encode(value, StandardCharsets.UTF_8));
    }
    return query.toString();
  }

  private String renderSharePage(
      Long id, ChallengeQueryService.ChallengeDetailView detail, MultiValueMap<String, String> params) {
    Challenge challenge = detail.challenge();
    String requestedLang = params.getFirst("lang");
    // lang 없는 예전 링크는 한국어 레거시 문구라 문서 언어도 ko로 둔다(기본 언어가 영어로 바뀌어도).
    String lang = SupportedLanguages.isSupported(requestedLang) ? requestedLang : "ko";
    PreviewCopy localized = SupportedLanguages.isSupported(requestedLang) ? PREVIEW_COPY.get(lang) : null;
    PreviewCopy copy = localized == null ? LEGACY_COPY : localized;
    String title = escape(challenge.getTitle()) + " | " + escape(copy.title())
        + (localized == null ? "" : " · RunRace");
    String distance = challenge.getGoalKm().stripTrailingZeros().toPlainString();
    String description = escape(copy.description().formatted(distance, detail.memberCount()));
    String pageUrl = appUrl + "/challenges/" + id;
    String targetUrl = escape(pageUrl + landingQuery(params));
    // Each language has its own OG identity, independent of the inviter and campaign.
    String ogUrl = localized == null ? pageUrl : appUrl + "/api/share/challenges/" + id + "?lang=" + lang;
    String ogImage = escape(appUrl + "/og-image.png");

    return
        """
        <!DOCTYPE html>
        <html lang="%s">
        <head>
          <meta charset="utf-8"/>
          <title>%s</title>
          <meta name="description" content="%s"/>
          <meta property="og:title" content="%s"/>
          <meta property="og:description" content="%s"/>
          <meta property="og:url" content="%s"/>
          <meta property="og:locale" content="%s"/>
          <meta property="og:site_name" content="RunRace"/>
          <meta property="og:image" content="%s"/>
          <meta property="og:image:width" content="1200"/>
          <meta property="og:image:height" content="630"/>
          <meta property="og:type" content="website"/>
          <meta name="twitter:card" content="summary_large_image"/>
          <meta http-equiv="refresh" content="0;url=%s"/>
        </head>
        <body>
          <p><a href="%s">%s</a></p>
        </body>
        </html>
        """
            .formatted(lang, title, description, title, description, escape(ogUrl), copy.ogLocale(),
                ogImage, targetUrl, targetUrl, escape(copy.link()));
  }

  private static String escape(String raw) {
    return HtmlUtils.htmlEscape(raw == null ? "" : raw, StandardCharsets.UTF_8.name());
  }
}
