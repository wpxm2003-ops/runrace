import { signOut } from "firebase/auth";
import { auth } from "./firebase";
import { nativeNavigate } from "./nativeNav";
import { AUTH_HINT_KEY } from "./AuthProvider";
import { beginLogout, endLogout, isLoggingOut } from "./accessToken";
import { clearSwrCaches } from "./swrCacheProvider";
import { appMutate } from "./swrMutate";
import { LOCALE_PARAM, localeEntryConfig, resolveEntryLocale } from "./i18n/localeEntry";

function loginRedirectUrl(returnTo?: string) {
  const { pathname, search, hash } = window.location;
  const ret = returnTo ?? pathname + search + hash;
  const entry = resolveEntryLocale(pathname, localeEntryConfig, window);
  const lang = entry.source === "link" ? `&${LOCALE_PARAM}=${entry.locale}` : "";
  return `/login?return=${encodeURIComponent(ret)}${lang}`;
}

export function redirectToLogin(returnTo?: string) {
  if (typeof window === "undefined") return;
  nativeNavigate(loginRedirectUrl(returnTo), { replace: true });
}

export function isAuthError(err: unknown): boolean {
  const msg = String(err);
  return (
    msg.includes("401") ||
    msg.includes("로그인이 필요") ||
    msg.includes("Unauthenticated") ||
    msg.includes("invalid_token") ||
    msg.includes("missing_bearer_token")
  );
}

export function handleAuthFailure(err: unknown, returnTo?: string): boolean {
  if (!isAuthError(err)) return false;
  redirectToLogin(returnTo);
  return true;
}

export type LogoutResult = "done" | "failed" | "busy";

/**
 * 로그아웃. 결과를 돌려준다 — "failed"면 호출부가 오류를 보여 주고 다시 시도하게 한다.
 * 진행 중에 또 부르면 아무것도 하지 않고 "busy". 성공을 확인한 뒤에만 첫 화면으로 보낸다.
 */
export async function logout(): Promise<LogoutResult> {
  if (isLoggingOut()) return "busy";
  // 동기로 '로그아웃 중'을 켠다: 세대를 올리고 토큰을 지우며, 사용자 상태를 즉시 null로 내린다.
  // 이 동안에는 새 토큰 교환·저장 JWT 사용·토큰 저장·진행 중 요청의 전송이 모두 막힌다.
  beginLogout();
  let succeeded = false;
  try {
    if (typeof window !== "undefined") {
      localStorage.removeItem(AUTH_HINT_KEY);
    }
    // 이전 계정의 응답(가져온 기록 포함)이 메모리·기기에 남지 않게 SWR 캐시를 모두 비운다.
    await clearSwrCaches(() => appMutate(() => true, undefined, { revalidate: false }));
    await signOut(auth);
    succeeded = true;
  } catch {
    // signOut 실패 — Firebase 세션이 남아 있을 수 있다. 상태를 풀고 토큰을 지운 뒤 실패를 알린다.
  } finally {
    endLogout(succeeded);
  }
  if (!succeeded) return "failed";
  if (typeof window !== "undefined") {
    nativeNavigate("/");
  }
  return "done";
}
