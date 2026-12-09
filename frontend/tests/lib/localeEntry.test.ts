import { describe, expect, it } from "vitest";
import { localeEntryConfig, localeSelectionHref, resolveEntryLocale } from "@/lib/i18n/localeEntry";

function resolve(path: string, languages: string[], stored: string | null = null, context: string | null = null) {
  const location = new URL(path, "https://runrace.co.kr");
  const browser = {
    location,
    navigator: { languages },
    localStorage: { getItem: () => stored },
    sessionStorage: { getItem: () => context },
  } as unknown as Window;
  return resolveEntryLocale(location.pathname, localeEntryConfig, browser);
}

describe("RunRace entry language", () => {
  it.each([
    ["en-GB", "en"], ["es-MX", "es"], ["ja-JP", "ja"], ["zh-Hant-TW", "zh"], ["ko-KR", "ko"],
  ])("maps the browser preference %s to %s", (tag, locale) => {
    expect(resolve("/", ["de-DE", tag, "en-US"])).toEqual({ locale, source: "browser" });
  });

  it("falls back to English for unsupported languages and malformed preferences", () => {
    expect(resolve("/login?lang=fr", ["fr-CA", "eng"], "fr", "xyz")).toEqual({ locale: "en", source: "default" });
    // 한국어는 기기 언어가 ko일 때 그대로 고른다(한국 사용자는 바뀌지 않는다).
    expect(resolve("/login", ["ko-KR", "en-US"])).toEqual({ locale: "ko", source: "browser" });
    expect(resolveEntryLocale("/", localeEntryConfig)).toEqual({ locale: "ko", source: "initial" });
  });

  it("prioritizes URL language, tab context, and manual preference in that order", () => {
    expect(resolve("/en/guides?lang=ko", ["es-ES"], "zh", "ja")).toEqual({ locale: "en", source: "path" });
    expect(resolve("/ja.html", ["en-US"], "ko")).toEqual({ locale: "ja", source: "path" });
    expect(resolve("/challenges/12?lang=ja", ["en-US"], "zh", "en")).toEqual({ locale: "ja", source: "link" });
    expect(resolve("/guides/ios", ["en-US"], "zh", "ja")).toEqual({ locale: "ja", source: "context" });
    expect(resolve("/login", ["en-US"], "zh")).toEqual({ locale: "zh", source: "stored" });
  });

  it("updates the explicit URL on language selection while preserving other query fields and the fragment", () => {
    const origin = "https://runrace.co.kr";
    expect(localeSelectionHref(new URL("/en/guides?utm_source=invite#install", origin), "ja"))
      .toBe("/ja/guides?utm_source=invite#install");
    expect(localeSelectionHref(new URL("/ja.html?lang=en", origin), "ko")).toBe("/?lang=ko");
    expect(localeSelectionHref(new URL("/challenges/12?inv=hello&lang=ja&utm_source=invite#race", origin), "en"))
      .toBe("/challenges/12?inv=hello&lang=en&utm_source=invite#race");
  });
});
