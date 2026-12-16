const TOKEN_KEY = "runrace_access_token";
const UID_KEY = "runrace_auth_uid";
const tokenListeners = new Set<() => void>();

export function onAccessTokenStored(listener: () => void) {
  tokenListeners.add(listener);
  return () => { tokenListeners.delete(listener); };
}

export function storeAccessToken(token: string, uid: string): void {
  // 로그아웃 중에는 어떤 경로로도 토큰을 저장하지 않는다.
  if (loggingOut) return;
  if (typeof window !== "undefined") {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(UID_KEY, uid);
    for (const listener of tokenListeners) {
      try { listener(); } catch { /* Optional consumers must not interrupt login. */ }
    }
  }
}

export function getAccessToken(): string | null {
  // 로그아웃 중에는 저장 JWT를 어떤 요청에도 쓰지 않는다.
  if (loggingOut || typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

/** Firebase UID — user 객체 없이도 SWR 키를 즉시 확정하기 위해 저장한다. */
export function getStoredAuthUid(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(UID_KEY);
}

/**
 * 인증 세대. 로그아웃을 시작할 때와 로그인된 계정이 바뀔 때(noteAuthUser) 올린다.
 * 그 전에 시작된 토큰 교환이 늦게 끝나도 세대가 다르면 결과를 저장하지 않는다(로그아웃한 계정의 JWT가 되살아나지 않게).
 */
let authGeneration = 0;

/**
 * 로그아웃 진행 중. Firebase signOut이 끝날 때까지 currentUser가 이전 계정으로 남아 있으므로,
 * 이 동안에는 새 토큰 교환·저장 JWT 사용·토큰 저장을 모두 막는다(beginLogout ~ endLogout).
 */
let loggingOut = false;
const logoutListeners = new Set<() => void>();
const logoutFailedListeners = new Set<() => void>();

/**
 * AuthProvider가 마지막으로 받은 Firebase 사용자 UID. undefined면 아직 인증 상태를 받기 전.
 * 앱 로그아웃(beginLogout)을 거치지 않는 계정 변경 — 다른 탭에서 다른 계정으로 로그인하거나
 * 로그아웃한 경우 — 도 인증 세대를 올려 이전 계정으로 시작한 작업을 멈추게 한다.
 */
let observedUid: string | null | undefined;

/** Firebase 인증 상태를 받을 때마다 부른다. 로그인되어 있던 계정이 바뀌거나 사라지면 세대를 올린다. */
export function noteAuthUser(uid: string | null): void {
  if (observedUid != null && observedUid !== uid) {
    authGeneration += 1;
    if (getStoredAuthUid() !== uid) clearAccessToken();
  }
  observedUid = uid;
}

/** 인증 상태를 한 번이라도 받았는지 — 받은 뒤에만 요청 사용자와 현재 Firebase 사용자를 대조한다. */
export function isAuthUserObserved(): boolean {
  return observedUid !== undefined;
}

export function currentAuthGeneration(): number {
  return authGeneration;
}

export function isLoggingOut(): boolean {
  return loggingOut;
}

/** 로그아웃 시작 — 동기로 상태를 켜고 세대를 올린 뒤 토큰을 지우고, 구독자(AuthProvider)에 알린다. */
export function beginLogout(): void {
  loggingOut = true;
  authGeneration += 1;
  clearAccessToken();
  for (const listener of logoutListeners) listener();
}

/**
 * 로그아웃 끝(signOut 성공·실패 모두) — 상태를 풀고 토큰을 한 번 더 지운다.
 * 실패면 구독자(AuthProvider)가 남아 있는 Firebase 사용자로 상태를 되돌려 다시 시도할 수 있게 한다.
 */
export function endLogout(succeeded = true): void {
  loggingOut = false;
  clearAccessToken();
  if (!succeeded) for (const listener of logoutFailedListeners) listener();
}

/** signOut이 실패했을 때 알림을 받는다. */
export function onLogoutFailed(listener: () => void): () => void {
  logoutFailedListeners.add(listener);
  return () => {
    logoutFailedListeners.delete(listener);
  };
}

/**
 * 인증 요청 도중 로그아웃이 시작됐는지. 요청을 시작할 때 잡은 세대와 지금이 다르거나
 * 로그아웃 중이면 true — 이전 계정 토큰으로 요청을 보내거나 다시 시도하지 않는다.
 */
export function isAuthStale(generation: number): boolean {
  return loggingOut || generation !== authGeneration;
}

/** 로그아웃이 시작되는 순간 알림을 받는다(사용자 상태를 즉시 null로 내리는 용도). */
export function onLogoutStart(listener: () => void): () => void {
  logoutListeners.add(listener);
  return () => {
    logoutListeners.delete(listener);
  };
}

export function clearAccessToken(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(UID_KEY);
  }
}
