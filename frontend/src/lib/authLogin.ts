import { Capacitor } from "@capacitor/core";
import { LOCALE_PARAM } from "./i18n/localeEntry";
import type { Locale } from "./i18n/translationTypes";

/** 카카오·네이버·인스타 등 인앱 브라우저 UA (Google OAuth disallowed_useragent) */
const KNOWN_IN_APP_UA =
  /KAKAOTALK|Instagram|FBAN|FBAV|Line\/|MicroMessenger|Twitter|Snapchat|DaumApps|NAVER\(inapp|NAVER\/[\d.]+ CFNetwork/i;

function isNaverInApp(ua: string): boolean {
  if (!/\bNAVER\b/i.test(ua)) return false;
  if (!/Mobile|Android|iPhone|iPad|iPod/i.test(ua)) return false;
  // Whale/Crosswalk 엔진 + NAVER 조합 (Android 네이버 인앱)
  if (/Whale\/|Crosswalk\/|NAVER\(inapp/i.test(ua)) return true;
  // iOS: Safari UA 뒤에 NAVER(...) 붙는 형태
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // Android: wv WebView + NAVER
  if (/Android/i.test(ua) && /;\s*wv\)/.test(ua)) return true;
  return false;
}

/** 카카오톡·네이버·인스타 등 인앱 브라우저 — Google OAuth 차단(disallowed_useragent) */
export function isInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  // APK WebView UA에도 "wv"가 들어가서 여기서 false 처리
  if (Capacitor.isNativePlatform()) return false;
  const ua = navigator.userAgent || "";
  if (KNOWN_IN_APP_UA.test(ua)) return true;
  if (isNaverInApp(ua)) return true;
  return false;
}

/** 카카오톡 인앱일 때만 Google 로그인 버튼을 숨기는 데 사용한다. */
export function isKakaoTalkInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  if (Capacitor.isNativePlatform()) return false;
  return /KAKAOTALK/i.test(navigator.userAgent || "");
}

/** signInWithRedirect 직전 sessionStorage 세팅 */
export function prepareOAuthRedirect(returnTo: string): void {
  sessionStorage.setItem(LOGIN_RETURN_KEY, returnTo);
  sessionStorage.setItem(LOGIN_PENDING_KEY, "1");
}

/**
 * 사용자가 로그인 팝업을 스스로 닫은 경우. 차단(blocked)과 명확히 구분해야 한다 —
 * 직접 닫은 사람에게 "팝업을 허용해 주세요"라고 안내하면 엉뚱한 지시가 된다.
 */
export function isPopupClosedByUser(e: unknown): boolean {
  if (e && typeof e === "object" && "code" in e) {
    if (String((e as { code: string }).code) === "auth/popup-closed-by-user") return true;
  }
  // 네이티브(Android) Google 로그인을 사용자가 취소한 경우도 조용히 닫는다. 앱이 쓰는 예전 GoogleSignIn 경로는
  // Google Play 서비스의 ApiException을 "12501: "(SIGN_IN_CANCELLED)로 넘기고, 다른 경로는 "...canceled..."를 넘긴다.
  return /popup-closed-by-user|closed by user|user cancel+ed|sign[- ]?in (was )?cancel+ed|(^|\D)12501:/i.test(
    String(e),
  );
}

export function isPopupBlockedError(e: unknown): boolean {
  if (e && typeof e === "object" && "code" in e) {
    const code = String((e as { code: string }).code);
    if (code === "auth/popup-closed-by-user") return false;
    if (code === "auth/popup-blocked" || code === "auth/cancelled-popup-request") {
      return true;
    }
  }
  const msg = String(e);
  if (/popup-closed-by-user|closed by user/i.test(msg)) return false;
  return /popup.*blocked|blocked.*popup/i.test(msg);
}

/**
 * localhost + 커스텀 authDomain(runrace.co.kr) 조합은 signInWithRedirect 복귀가 자주 실패한다.
 */
export function canOAuthRedirectFallback(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "";
  if ((host === "localhost" || host === "127.0.0.1") && authDomain === "runrace.co.kr") {
    return false;
  }
  return true;
}

/** AuthRedirectHandler redirect 복귀 실패 시 로그인 페이지에 표시 */
export const OAUTH_REDIRECT_FAILED_KEY = "runrace_oauth_redirect_failed";

export function buildLoginPageUrl(returnTo: string, locale: Locale): string {
  if (typeof window === "undefined") return "/login";
  const base = `${window.location.origin}/login?${LOCALE_PARAM}=${locale}`;
  if (!returnTo || returnTo === "/") return base;
  return `${base}&return=${encodeURIComponent(returnTo)}`;
}

/** A language change on login also applies to the invite we return to. */
export function loginReturnPath(raw: string | null, locale?: Locale): string {
  const path = safeReturnPath(raw);
  if (!locale) return path;
  const url = new URL(path, RETURN_PATH_BASE);
  if (!url.searchParams.has(LOCALE_PARAM) || url.searchParams.get(LOCALE_PARAM) === locale) return path;
  url.searchParams.set(LOCALE_PARAM, locale);
  // 다시 조립한 경로도 같은 검사를 거친다(정규화된 pathname이 그대로 이동 대상이 된다).
  return safeReturnPath(url.pathname + url.search + url.hash);
}

/**
 * 인앱 브라우저 → 시스템 브라우저(Chrome/Safari)로 로그인 페이지 열기.
 * `copyPrompt`는 iOS에서 클립보드 복사가 막혔을 때 주소와 함께 띄우는 안내(화면 언어로 번역된 문구)다.
 */
export async function openInExternalBrowser(
  url: string,
  copyPrompt: string,
): Promise<"intent" | "copy" | "window"> {
  const ua = navigator.userAgent || "";
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);

  if (isAndroid) {
    // 카카오톡 인앱은 window.open()에 WindowProxy만 반환하고 실제 외부 브라우저를 열지
    // 않는 경우가 있다. popup 성공 여부를 먼저 확인하면 intent까지 도달하지 못하므로,
    // Android에서는 Chrome intent를 가장 먼저 실행한다.
    const path = url.replace(/^https?:\/\//, "");
    const chromeIntent =
      `intent://${path}#Intent;scheme=https;action=android.intent.action.VIEW;` +
      `category=android.intent.category.BROWSABLE;package=com.android.chrome;` +
      `S.browser_fallback_url=${encodeURIComponent(url)};end`;
    window.location.assign(chromeIntent);
    return "intent";
  }

  if (isIOS) {
    // 웹 페이지에서는 Safari를 강제로 여는 URL scheme이 없다. googlechromes://는
    // Chrome이 없는 기기에서 아무 반응이 없으므로, 주소를 복사해 Safari/Chrome에서
    // 직접 열도록 안내하는 편이 확실하다.
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt(copyPrompt, url);
    }
    return "copy";
  }

  // Android/iOS가 아닌 인앱 브라우저는 target=_blank가 외부 브라우저로 열리는 경우가 많다.
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  const popup = window.open(url, "_blank", "noopener,noreferrer");
  if (popup) return "window";

  return "copy";
}

export const LOGIN_RETURN_KEY = "runrace_login_return";

/** signInWithRedirect 직후 백엔드 동기화 필요 */
export const LOGIN_PENDING_KEY = "runrace_oauth_pending";

const RETURN_PATH_BASE = "https://runrace.invalid";

/**
 * 앱 안 경로만 통과시킨다. 앞 두 글자만 보면 `/.//evil.com`·`/%2e//evil.com`처럼
 * 점 구간이 정규화된 뒤 `//evil.com`(외부 호스트)이 되는 입력을 놓치므로,
 * 브라우저와 같은 규칙으로 해석한 결과의 출처와 경로도 확인한다.
 */
export function safeReturnPath(raw: string | null | undefined): string {
  if (!raw?.startsWith("/")) return "/";
  const cleaned = raw.replace(/[\t\n\r]/g, "");
  const prefix = cleaned.slice(0, 2);
  if (prefix === "//" || prefix === "/\\") return "/";
  let url: URL;
  try {
    url = new URL(cleaned, RETURN_PATH_BASE);
  } catch {
    return "/";
  }
  if (url.origin !== RETURN_PATH_BASE || url.pathname.startsWith("//")) return "/";
  return raw;
}
