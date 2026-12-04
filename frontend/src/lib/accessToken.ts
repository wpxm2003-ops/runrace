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

/**
 * 인증 세대. 로그아웃을 시작할 때 올린다. 그 전에 시작된 토큰 교환이 늦게 끝나도
 * 세대가 다르면 결과를 저장하지 않는다(로그아웃한 계정의 JWT가 되살아나지 않게).
 */
let authGeneration = 0;

export function currentAuthGeneration(): number {
  return authGeneration;
}

export function bumpAuthGeneration(): void {
  authGeneration += 1;
}

export function clearAccessToken(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(UID_KEY);
  }
}
