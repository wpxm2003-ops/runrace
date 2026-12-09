import type { Locale } from "@/lib/i18n/translationTypes";
import { localeEntryConfig, resolveEntryLocale } from "@/lib/i18n/localeEntry";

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

type ErrorBoundaryBrowser = NonNullable<Parameters<typeof resolveEntryLocale>[2]> & {
  document: Pick<Document, "documentElement">;
};

/**
 * 오류 경계의 언어 — 지금 화면 언어와 같게.
 * 언어가 확정된 화면이면 문서 언어(<html lang>, 계정 언어를 따른 경우 포함)를, 확정 전이면 화면과 같은 규칙
 * (경로 접두사 → ?lang → 탭 문맥 → 저장값 → 기기 언어 → 영어)으로 고른다.
 */
export function pickErrorBoundaryLocale(browser: ErrorBoundaryBrowser): Locale {
  const root = browser.document.documentElement;
  if (!root.hasAttribute("data-locale-pending") && supported(root.lang)) return root.lang;
  try {
    return resolveEntryLocale(browser.location.pathname, localeEntryConfig, browser).locale;
  } catch {
    return "en";
  }
}

/** 지금 화면 언어에 맞는 오류 경계 문구. 브라우저 밖에서는 영어. */
export function errorBoundaryText(): ErrorBoundaryText {
  if (typeof window === "undefined") return ERROR_BOUNDARY_TEXT.en;
  return ERROR_BOUNDARY_TEXT[pickErrorBoundaryLocale(window)];
}
