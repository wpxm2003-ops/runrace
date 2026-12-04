import { apiErrorTexts } from "./errorTexts";

/**
 * 로그아웃·계정 전환으로 오래된 인증 작업을 멈췄을 때 던진다. 401이 아니며 로그인 유도로 다루지 않는다
 * (메시지에 401·로그인 문구를 넣지 않는다 — isAuthError가 문자열로 판정한다).
 */
export class StaleAuthError extends Error {
  constructor() {
    super("auth_cancelled");
    this.name = "StaleAuthError";
  }
}

export function isStaleAuthError(err: unknown): boolean {
  return err instanceof StaleAuthError;
}

/** API fetch 실패 시 status를 담아 SWR 재시도 여부를 판단한다. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/**
 * 표시용 에러 메시지 병합. 인자 순서대로 첫 번째 존재하는 에러를 문자열로 반환한다.
 * (액션 에러를 페치 에러보다 앞에 두면 우선 표시된다.) 모두 없으면 null.
 */
export function firstErrorMessage(...errors: unknown[]): string | null {
  for (const e of errors) {
    if (e != null) return String(e);
  }
  return null;
}

/** 404(존재하지 않음) 에러인지 — 친절한 not-found 문구 표시 판단용. */
export function isNotFoundError(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 404;
  if (err instanceof Error) {
    return /^API 404:/.test(err.message) || err.message.includes("_not_found");
  }
  return false;
}

/**
 * 에러를 사용자에게 보여줄 문자열로 변환. 없으면 null.
 * 5xx → 서버 오류 문구, 그 밖의 실패 → 네트워크 문구. 문구는 로케일별로 등록된다
 * ({@link apiErrorTexts}).
 */
export function toDisplayError(err: unknown): string | null {
  if (err == null) return null;
  if (err instanceof ApiError) {
    if (err.status >= 500) return apiErrorTexts().serverError;
    return String(err);
  }
  return apiErrorTexts().networkError;
}

/** fetch 에러를 표시 문자열로 변환. 404면 친절 메시지로 교체. */
export function fetchErrorMessage(err: unknown, notFoundMessage: string): string | null {
  if (err == null) return null;
  if (isNotFoundError(err)) return notFoundMessage;
  return toDisplayError(err);
}

export function isRetryableApiError(err: unknown): boolean {
  if (err instanceof StaleAuthError) return false;
  if (err instanceof ApiError) {
    return err.status >= 500;
  }
  if (err instanceof Error) {
    const match = err.message.match(/^API (\d{3}):/);
    if (match) {
      const status = Number(match[1]);
      return status >= 500;
    }
  }
  // 네트워크 단절·타임아웃 등 (status 없음)
  return true;
}
