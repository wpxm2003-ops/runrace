import { Capacitor } from "@capacitor/core";
import { nativeNavigate } from "./nativeNav";
import { INVITE_PARAM, raceReturnPath } from "./raceInvite";

/** 앱이 가로채는 호스트 (App Links). */
const APP_HOSTS = new Set(["runrace.co.kr", "www.runrace.co.kr"]);

/**
 * 외부(카카오톡 공유 등)에서 App Links로 앱에 들어온 https URL을 SPA 경로로 이동시킨다.
 * - 카카오 OAuth 콜백은 KakaoOAuthBootstrap이 처리하므로 여기선 건너뛴다.
 * - 공유용 OG 프록시 경로(/api/share/...)는 실제 상세 페이지로 매핑한다.
 */
export function processIncomingDeepLink(url: string): boolean {
  if (!Capacitor.isNativePlatform()) return false;

  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (!APP_HOSTS.has(u.hostname)) return false;
  if (u.pathname.startsWith("/kakao/callback")) return false; // Kakao 핸들러 소관

  nativeNavigate(mapToInternalPath(u.pathname, u.search, u.hash));
  return true;
}

export function mapToInternalPath(pathname: string, search: string, hash = ""): string {
  // 공유 링크의 OG 프록시 경로 → 실제 상세 페이지. 초대자 검증과 쿼리 전달은 상세 링크와 공유한다.
  // 끝에 `.html`·하위 경로가 붙은 링크도 상세로 보낸다(예전 동작). `7abc`처럼 숫자 뒤에 바로 붙은 문자는 거른다.
  const shareChallenge = pathname.match(/^\/api\/share\/challenges\/(\d+)(?:\.html)?(?:\/|$)/);
  if (shareChallenge) {
    const inviter = new URLSearchParams(search).get(INVITE_PARAM);
    return raceReturnPath(Number(shareChallenge[1]), inviter, search, hash);
  }
  return pathname + search + hash;
}

/**
 * 현재 위치(window.location)를 설치된 앱으로 여는 Android intent:// URL을 조립한다.
 * 앱이 설치돼 있으면 App Links 경로로 열리고, 미설치면 fallbackUrl로 떨어진다.
 * fallbackUrl은 호출부에서 encodeURIComponent 된 값을 넘긴다.
 */
export function buildAppIntentUrl(fallbackUrl: string): string {
  const { host, pathname, search } = window.location;
  return (
    `intent://${host}${pathname}${search}` +
    `#Intent;scheme=https;package=com.runrace.app;` +
    `S.browser_fallback_url=${fallbackUrl};end`
  );
}
