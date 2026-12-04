import { signOut } from "firebase/auth";
import { auth } from "./firebase";
import { nativeNavigate } from "./nativeNav";
import { AUTH_HINT_KEY } from "./AuthProvider";
import { beginLogout, endLogout } from "./accessToken";
import { clearSwrCaches } from "./swrCacheProvider";
import { appMutate } from "./swrMutate";

function loginRedirectUrl(returnTo?: string) {
  const ret =
    returnTo ??
    (typeof window !== "undefined"
      ? window.location.pathname + window.location.search
      : "/");
  return `/login?return=${encodeURIComponent(ret)}`;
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

export async function logout() {
  // 동기로 '로그아웃 중'을 켠다: 세대를 올리고 토큰을 지우며, 사용자 상태를 즉시 null로 내린다.
  // 이 동안에는 새 토큰 교환·저장 JWT 사용·토큰 저장이 모두 막힌다(accessToken).
  beginLogout();
  try {
    if (typeof window !== "undefined") {
      localStorage.removeItem(AUTH_HINT_KEY);
    }
    // 이전 계정의 응답(가져온 기록 포함)이 메모리·기기에 남지 않게 SWR 캐시를 모두 비운다.
    await clearSwrCaches(() => appMutate(() => true, undefined, { revalidate: false }));
    await signOut(auth);
  } catch {
    // signOut이 실패해도 아래에서 상태를 풀고 토큰을 지운 뒤 첫 화면으로 보낸다.
  } finally {
    endLogout();
  }
  if (typeof window !== "undefined") {
    nativeNavigate("/");
  }
}
