/**
 * 같은 이메일 계정 안내 창의 상태. 로그인 화면·카카오 콜백·딥링크 복귀·일반 API 요청 어디서든
 * 409(account_exists_other_provider)를 받으면 여기에 올리고, AppShell에 한 번 붙은
 * AccountConflictDialog가 띄운다. 페이지 이동과 무관하게 한 곳에서 처리하려는 것이다.
 */

/**
 * firebase: 구글 등 Firebase 로그인은 이미 됐지만 서버 계정이 없다 — "새 계정"은 같은 Firebase
 * 토큰으로 표시를 붙여 다시 교환하고, "원래 방법"은 Firebase에서 로그아웃한다.
 * kakao: 카카오는 Firebase 로그인 전 단계에서 멈췄다 — 보류 가입 토큰으로 잇거나 버린다.
 */
export type AccountConflict =
  | { kind: "firebase"; providers: string[]; returnTo: string }
  | { kind: "kakao"; providers: string[]; returnTo: string; pendingSignupToken: string };

import { safeReturnPath } from "./authLogin";

type Listener = () => void;

let current: AccountConflict | null = null;
const listeners = new Set<Listener>();

function emit() {
  for (const fn of listeners) fn();
}

export function getAccountConflict(): AccountConflict | null {
  return current;
}

/**
 * 안내 창을 띄운다. 이미 떠 있으면(같은 상황의 요청 여러 개) 처음 것을 유지한다.
 *
 * <p>replace는 로그인 흐름(로그인 화면·리다이렉트 복귀·카카오)이 직접 띄울 때 쓴다. 로그인 직후
 * 다른 화면 요소의 API 요청이 먼저 409를 받아 띄운 안내보다, 돌아갈 곳을 정확히 아는 로그인 흐름의
 * 안내가 우선한다.
 */
export function showAccountConflict(conflict: AccountConflict, opts: { replace?: boolean } = {}): void {
  if (current && !(opts.replace && !isSameDecision(current, conflict))) return;
  current = conflict;
  emit();
}

function isSameDecision(a: AccountConflict, b: AccountConflict): boolean {
  return a.kind === b.kind
    && a.returnTo === b.returnTo
    && (a.kind !== "kakao" || b.kind !== "kakao" || a.pendingSignupToken === b.pendingSignupToken);
}

/**
 * 일반 API 요청이 안내를 띄울 때의 돌아갈 곳 — 지금 화면. 로그인 화면이면 그 화면의 return 값
 * (로그인 화면으로 돌아가면 로그인된 채 머물게 된다).
 */
export function returnPathForCurrentPage(): string {
  if (typeof window === "undefined" || !window.location) return "/";
  const { pathname, search } = window.location;
  if (pathname.startsWith("/login") || pathname.startsWith("/kakao/callback")) {
    const ret = safeReturnPath(new URLSearchParams(search ?? "").get("return"));
    return ret.startsWith("/login") ? "/" : ret;
  }
  return pathname + (search ?? "");
}

export function clearAccountConflict(): void {
  if (!current) return;
  current = null;
  emit();
}

export function subscribeAccountConflict(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 로그인 화면에서 강조할 방법 — 기존 계정의 첫 번째 방식(구글·카카오만). */
export function highlightProvider(providers: string[]): "google" | "kakao" | null {
  const first = providers.find((p) => p === "google" || p === "kakao");
  return (first as "google" | "kakao" | undefined) ?? null;
}

/** "원래 방법으로 로그인" 뒤 갈 로그인 화면 주소 — 강조할 방법과 돌아갈 곳을 싣는다. */
export function loginUrlForOriginalMethod(conflict: AccountConflict): string {
  const params = new URLSearchParams();
  const highlight = highlightProvider(conflict.providers);
  if (highlight) params.set("highlight", highlight);
  if (conflict.returnTo && conflict.returnTo !== "/") params.set("return", conflict.returnTo);
  const query = params.toString();
  return query ? `/login?${query}` : "/login";
}
