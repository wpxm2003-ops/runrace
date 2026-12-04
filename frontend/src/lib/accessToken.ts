const TOKEN_KEY = "runrace_access_token";
const UID_KEY = "runrace_auth_uid";

export function storeAccessToken(token: string, uid: string): void {
  if (typeof window !== "undefined") {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(UID_KEY, uid);
  }
}

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

/** Firebase UID — user 객체 없이도 SWR 키를 즉시 확정하기 위해 저장한다. */
export function getStoredAuthUid(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(UID_KEY);
}

/** JWT 만료 여유 — 요청이 서버에 닿는 사이 만료되는 경우까지 만료로 본다. */
const EXPIRY_SKEW_MS = 30_000;

/**
 * 자체 JWT의 exp가 지났는지. 해석할 수 없는 토큰은 만료로 보지 않는다(서버 판단에 맡긴다).
 * 선택 인증 공개 조회는 만료 토큰을 조용히 익명으로 처리하므로, 보내기 전에 걸러야 한다.
 */
export function isAccessTokenExpired(token: string, now = Date.now()): boolean {
  try {
    const part = token.split(".")[1];
    if (!part) return false;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === "number" && exp * 1000 <= now + EXPIRY_SKEW_MS;
  } catch {
    return false;
  }
}

/** 저장된 JWT가 있는데 만료됐으면 true. */
export function isStoredAccessTokenExpired(): boolean {
  const token = getAccessToken();
  return token != null && isAccessTokenExpired(token);
}

export function clearAccessToken(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(UID_KEY);
  }
}
