import { currentAuthGeneration, isAuthStale, isLoggingOut } from "@/lib/accessToken";
import { auth } from "@/lib/firebase";
import { apiUrl } from "./client";
import { toDisplayError } from "./apiError";
import { isNsmReportPath } from "@/lib/nsmReportRoute";

export type ClientErrorReport = {
  message: string;
  stack?: string | null;
  /** 'error' | 'unhandledrejection' | 'react' 등 */
  kind?: string;
  url?: string;
};

export function reportAndDisplay(e: unknown): string {
  void reportClientError({
    message: e instanceof Error ? e.message : String(e),
    stack: e instanceof Error ? (e.stack ?? null) : null,
    kind: "action",
  });
  return toDisplayError(e) ?? String(e);
}

const MAX_MESSAGE = 2_000;
const MAX_STACK = 8_000;

// 같은 에러가 렌더 루프 등으로 폭주해 DB를 채우지 않도록 세션 단위로 1회만 보고한다.
const reported = new Set<string>();

/**
 * 클라이언트 에러를 백엔드 수집 엔드포인트로 best-effort 전송한다.
 * 절대 throw 하지 않으며(보고 실패가 새 에러를 만들지 않도록), 로그인 상태면 토큰을 실어 user_id를 남긴다.
 */
export async function reportClientError(report: ClientErrorReport): Promise<void> {
  try {
    const message = (report.message || "(no message)").slice(0, MAX_MESSAGE);
    const url =
      report.url ?? (typeof window !== "undefined" ? window.location.href : undefined);
    if (typeof window !== "undefined"
        && (isNsmReportPath(window.location.pathname)
          || (url && isNsmReportPath(new URL(url, window.location.href).pathname)))) return;

    const signature = `${report.kind ?? "error"}|${message}|${url ?? ""}`;
    if (reported.has(signature)) return;
    reported.add(signature);

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    // 로그아웃 중이거나 토큰을 받는 사이 로그아웃이 시작되면 이전 계정 토큰을 붙이지 않고 익명으로 보고한다.
    const generation = currentAuthGeneration();
    const user = isLoggingOut() ? null : auth.currentUser;
    if (user) {
      try {
        const token = await user.getIdToken();
        // Firebase는 리스너 통지(세대 증가)보다 currentUser를 먼저 바꾼다 — 세대만 보면 그 사이
        // 다른 계정으로 바뀐 상태에서 이전 계정 토큰이 붙으므로, 시작한 계정이 그대로일 때만 붙인다.
        if (!isAuthStale(generation) && auth.currentUser?.uid === user.uid) {
          headers.Authorization = `Bearer ${token}`;
        }
      } catch {
        // 토큰 없이 익명으로 보고
      }
    }
    if (isAuthStale(generation)) delete headers.Authorization;

    await fetch(apiUrl("/api/client-errors"), {
      method: "POST",
      headers,
      body: JSON.stringify({
        message,
        stack: report.stack ? report.stack.slice(0, MAX_STACK) : null,
        url,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
        kind: report.kind ?? "error",
      }),
      keepalive: true,
    });
  } catch {
    // 보고 자체의 실패는 무시한다.
  }
}
