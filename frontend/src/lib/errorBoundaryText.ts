import type { Locale } from "@/lib/i18n/translationTypes";
import { localeEntryConfig } from "@/lib/i18n/localeEntry";

/**
 * 오류 경계(ErrorBoundary) 문구. 오류 경계는 로케일 프로바이더 밖에서도 렌더될 수 있어
 * 사전(translations)·useLocale에 기대지 않는 작은 정적 표를 둔다.
 */
export type ErrorBoundaryText = { title: string; body: string; retry: string };

export const ERROR_BOUNDARY_TEXT: Record<Locale, ErrorBoundaryText> = {
  ko: { title: "문제가 발생했어요", body: "새로고침 후 다시 시도해 주세요.", retry: "새로고침" },
  en: { title: "Something went wrong", body: "Please refresh and try again.", retry: "Refresh" },
  es: { title: "Algo salió mal", body: "Actualiza la página e inténtalo de nuevo.", retry: "Actualizar" },
  ja: { title: "問題が発生しました", body: "ページを再読み込みして、もう一度お試しください。", retry: "再読み込み" },
  zh: { title: "出了点问题", body: "请刷新页面后重试。", retry: "刷新" },
};

function supported(value: string | null | undefined): value is Locale {
  return localeEntryConfig.codes.includes(value as Locale);
}

/** 저장된 언어 → 기기 언어 목록(앞에서부터) → 영어 순으로 고른다. */
export function pickErrorBoundaryLocale(
  stored: string | null | undefined,
  languages: readonly (string | null | undefined)[],
): Locale {
  if (supported(stored)) return stored;
  for (const tag of languages) {
    const primary = tag?.toLowerCase().split(/[-_]/)[0];
    if (supported(primary)) return primary;
  }
  return "en";
}

/** 지금 브라우저(저장된 언어·navigator)에 맞는 오류 경계 문구. 브라우저 밖에서는 영어. */
export function errorBoundaryText(): ErrorBoundaryText {
  if (typeof window === "undefined") return ERROR_BOUNDARY_TEXT.en;
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(localeEntryConfig.preferenceKey);
  } catch {
    // 저장소를 못 쓰면 기기 언어로 고른다.
  }
  const nav = window.navigator;
  const languages = nav?.languages?.length ? nav.languages : [nav?.language];
  return ERROR_BOUNDARY_TEXT[pickErrorBoundaryLocale(stored, languages)];
}
