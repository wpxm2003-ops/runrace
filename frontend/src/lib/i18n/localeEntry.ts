import type { LocaleSource } from "./localeSource";
import type { Locale } from "./translationTypes";

export const LOCALES: { code: Locale; label: string }[] = [
  { code: "ko", label: "한국어" },
  { code: "en", label: "English" },
  { code: "es", label: "Español" },
  { code: "ja", label: "日本語" },
  { code: "zh", label: "中文" },
];

export const LOCALE_PARAM = "lang";
export const localeEntryConfig = {
  codes: LOCALES.map(({ code }) => code),
  queryKey: LOCALE_PARAM,
  preferenceKey: "runrace_locale",
  contextKey: "runrace_entry_locale",
};

type LocaleState = { locale: Locale; source: LocaleSource };
type EntryBrowser = Pick<Window, "location" | "localStorage" | "sessionStorage" | "navigator">;

/** Also runs inline before paint. Keep this function self-contained. */
export function resolveEntryLocale(
  pathname: string,
  config: typeof localeEntryConfig,
  browser?: EntryBrowser,
): LocaleState {
  const supported = (value: string | null | undefined): value is Locale =>
    config.codes.includes(value as Locale);
  const first = pathname.split("/")[1]?.replace(/\.html$/, "");
  if (supported(first)) return { locale: first, source: "path" };
  if (!browser) return { locale: "ko", source: "initial" };

  const query = new URLSearchParams(browser.location.search).get(config.queryKey);
  if (supported(query)) return { locale: query, source: "link" };

  try {
    const context = browser.sessionStorage.getItem(config.contextKey);
    if (supported(context)) return { locale: context, source: "context" };
  } catch {
    // Storage can be disabled independently of the browser language APIs.
  }
  try {
    const stored = browser.localStorage.getItem(config.preferenceKey);
    if (supported(stored)) return { locale: stored, source: "stored" };
  } catch {
    // Continue with the device preferences.
  }

  const { languages, language } = browser.navigator;
  for (const tag of languages?.length ? languages : [language]) {
    const primary = tag?.toLowerCase().split(/[-_]/)[0];
    if (supported(primary)) return { locale: primary, source: "browser" };
  }
  // 기기 언어가 지원 언어가 아니면(독일어·프랑스어 등) 영어로 — 한국어는 기기 언어가 ko일 때 위에서 고른다.
  // 접두사 없는 공개 페이지의 사전 렌더(위 "initial")는 한국어 정식 URL이라 그대로 한국어다.
  return { locale: "en", source: "default" };
}

export function localeSelectionHref(current: URL, next: Locale): string {
  const url = new URL(current);
  const { locale, source } = resolveEntryLocale(url.pathname, localeEntryConfig);
  if (source === "path" && locale !== next) {
    // Localized public pages have matching SEO routes. Korean uses the unprefixed path.
    const suffix = url.pathname.replace(/\.html$/, "").slice(locale.length + 1);
    url.pathname = (next === "ko" ? suffix : `/${next}${suffix}`) || "/";
  }
  if (url.searchParams.has(LOCALE_PARAM) && url.searchParams.get(LOCALE_PARAM) !== next) {
    url.searchParams.set(LOCALE_PARAM, next);
  }
  return url.pathname + url.search + url.hash;
}
