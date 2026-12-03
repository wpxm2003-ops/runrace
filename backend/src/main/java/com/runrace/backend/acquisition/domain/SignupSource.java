package com.runrace.backend.acquisition.domain;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * 가입 경로 한 건 — 클라이언트가 보낸 값을 저장 가능한 형태로 다듬은 결과.
 *
 * <p>값은 사용자가 바꿀 수 있는 주소(UTM)에서 오므로 믿지 않는다. 앞뒤 공백·제어 문자를 지우고
 * 길이를 자르며, 빈 값은 null로 둔다. source·medium은 소문자로 맞춰 "Blind"와 "blind"가 따로
 * 세지지 않게 한다. referrer는 도메인 형식이 아니면 버린다.
 *
 * @param source utm_source 또는 앱 내부 링크 출처(예: invite)
 * @param medium utm_medium
 * @param campaign utm_campaign 또는 앱 내부 링크 대상(예: race:123). 대소문자를 그대로 둔다
 * @param referrerDomain 첫 방문의 바깥 referrer 도메인(www. 제외)
 */
public record SignupSource(String source, String medium, String campaign, String referrerDomain) {
  public static final int SOURCE_MAX = 100;
  public static final int MEDIUM_MAX = 100;
  public static final int CAMPAIGN_MAX = 150;
  public static final int REFERRER_DOMAIN_MAX = 255;

  private static final Pattern CONTROL_CHARS = Pattern.compile("[\\p{Cc}\\p{Cf}]");
  /** 라벨(영숫자·하이픈)을 점으로 이은 호스트 이름. punycode(xn--) 도메인도 이 형식이다. */
  private static final Pattern DOMAIN = Pattern.compile(
      "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$");

  public static SignupSource of(
      String source, String medium, String campaign, String referrerDomain) {
    return new SignupSource(
        lower(clean(source, SOURCE_MAX)),
        lower(clean(medium, MEDIUM_MAX)),
        clean(campaign, CAMPAIGN_MAX),
        domain(referrerDomain));
  }

  /** 모든 칸이 비었으면 직접 유입(주소창·북마크·앱 바로 열기 등). */
  public boolean isDirect() {
    return source == null && medium == null && campaign == null && referrerDomain == null;
  }

  static String clean(String raw, int max) {
    if (raw == null) return null;
    String value = CONTROL_CHARS.matcher(raw).replaceAll("").strip();
    if (value.isEmpty()) return null;
    if (value.length() > max) {
      int end = max;
      // 서로게이트 쌍 중간에서 자르지 않는다(이모지 등).
      if (Character.isHighSurrogate(value.charAt(end - 1))) end--;
      value = value.substring(0, end).strip();
    }
    return value.isEmpty() ? null : value;
  }

  private static String lower(String value) {
    return value == null ? null : value.toLowerCase(Locale.ROOT);
  }

  private static String domain(String raw) {
    String value = lower(clean(raw, REFERRER_DOMAIN_MAX + 4));
    if (value == null) return null;
    if (value.endsWith(".")) value = value.substring(0, value.length() - 1);
    if (value.startsWith("www.")) value = value.substring(4);
    if (value.isEmpty() || value.length() > REFERRER_DOMAIN_MAX) return null;
    return DOMAIN.matcher(value).matches() ? value : null;
  }
}
