import { signOut } from "firebase/auth";
import { auth } from "./firebase";
import { nativeNavigate } from "./nativeNav";
import { AUTH_HINT_KEY } from "./AuthProvider";
import { beginLogout, endLogout, isLoggingOut } from "./accessToken";
import { clearBannerRowsCache } from "./healthConnectBannerCache";
import { clearSwrCaches } from "./swrCacheProvider";
import { appMutate } from "./swrMutate";
import { LOCALE_PARAM, localeEntryConfig, resolveEntryLocale } from "./i18n/localeEntry";
// apiError는 errorTexts만 의존한다 — client.ts(→ auth.ts) 순환을 만들지 않도록 index가 아닌 파일에서 직접 가져온다.
import { ApiError } from "./api/apiError";
import { currentRegisteredPushToken, pausePushTokenSync } from "./pushPermission";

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
  if (err instanceof ApiError) return err.status === 401;
  // ApiError가 아닌 경로(직접 fetch 등)는 서버·토큰 오류 코드 문자열로 판정한다.
  const msg = String(err);
  return (
    msg.includes("API 401") ||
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

/** 푸시 토큰 해제를 기다리는 최대 시간 — 응답이 늦어도 로그아웃이 막히지 않게 한다. */
const PUSH_UNREGISTER_TIMEOUT_MS = 3000;
let unregisteringPush = false;

/**
 * 이 기기의 푸시 토큰 등록을 서버에서 해제한다(best-effort). 인증 토큰을 지우기 전에 불러야 한다.
 * 실패·시간 초과는 무시한다 — 로그아웃을 막지 않는다.
 */
async function unregisterPushTokenBestEffort(pending: Promise<unknown> | null): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_UNREGISTER_TIMEOUT_MS);
  try {
    if (pending) {
      await Promise.race([
        pending.catch(() => {}),
        new Promise<void>((resolve) => {
          controller.signal.addEventListener("abort", () => resolve(), { once: true });
        }),
      ]);
    }
    const registered = currentRegisteredPushToken(user.uid);
    if (!registered || controller.signal.aborted) return;
    // 동적 import: api/push → client → auth 정적 순환을 피한다.
    const { unregisterDeviceToken } = await import("./api/push");
    await unregisterDeviceToken(user, registered, controller.signal);
  } catch {
    // 해제 실패는 로그아웃을 막지 않는다.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 로그아웃. 결과를 돌려준다 — "failed"면 호출부가 오류를 보여 주고 다시 시도하게 한다.
 * 진행 중에 또 부르면 아무것도 하지 않고 "busy". 성공을 확인한 뒤에만 첫 화면으로 보낸다.
 */
export async function logout(opts: { redirectTo?: string } = {}): Promise<LogoutResult> {
  if (isLoggingOut() || unregisteringPush) return "busy";
  const pushSync = pausePushTokenSync();
  unregisteringPush = true;
  try {
    if (pushSync.pending || currentRegisteredPushToken(auth.currentUser?.uid)) {
      await unregisterPushTokenBestEffort(pushSync.pending);
    }
    // 토큰을 해제한 뒤 바로 인증 세대를 올려 이전 계정의 쓰기를 막는다.
    beginLogout();
  } finally {
    pushSync.resume();
    unregisteringPush = false;
  }
  let succeeded = false;
  try {
    if (typeof window !== "undefined") {
      localStorage.removeItem(AUTH_HINT_KEY);
    }
    // 이전 계정의 응답(가져온 기록 포함)이 메모리·기기에 남지 않게 SWR 캐시를 모두 비운다.
    // Health Connect 배너 목록(메모리 전용)도 함께 — 동기라 SWR 정리가 실패해도 먼저 비워진다.
    clearBannerRowsCache();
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
    nativeNavigate(opts.redirectTo ?? "/");
  }
  return "done";
}
