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

/** 같은 이메일의 다른 로그인 방식 계정이 있어 서버가 가입을 멈췄을 때(409) 내려주는 코드. */
export const ACCOUNT_EXISTS_CODE = "account_exists_other_provider";

/**
 * 로그인했더니 같은(인증된) 이메일 계정이 다른 방식(구글·카카오)으로 이미 있다 — 서버는 계정을
 * 만들지 않았다. 사용자가 "원래 방법으로 로그인"과 "새 계정으로 시작" 중에 고른다.
 * 카카오는 인가 코드를 다시 쓸 수 없어 보류 가입 토큰(10분, 1회용)이 함께 온다.
 */
export class AccountExistsError extends ApiError {
  readonly providers: string[];
  readonly pendingSignupToken: string | null;

  constructor(providers: string[], pendingSignupToken: string | null) {
    super(409, `API 409: ${ACCOUNT_EXISTS_CODE}`);
    this.name = "AccountExistsError";
    this.providers = providers;
    this.pendingSignupToken = pendingSignupToken;
  }
}

/** 409 응답 본문이 같은 이메일 안내면 AccountExistsError로, 아니면 null. */
export function parseAccountExists(status: number, body: string): AccountExistsError | null {
  if (status !== 409) return null;
  try {
    const data = JSON.parse(body) as {
      error?: unknown;
      providers?: unknown;
      pendingSignupToken?: unknown;
    };
    if (data.error !== ACCOUNT_EXISTS_CODE) return null;
    const providers = Array.isArray(data.providers)
      ? data.providers.filter((p): p is string => typeof p === "string")
      : [];
    const token = typeof data.pendingSignupToken === "string" ? data.pendingSignupToken : null;
    return new AccountExistsError(providers, token);
  } catch {
    return null;
  }
}

export function isAccountExistsError(err: unknown): err is AccountExistsError {
  return err instanceof AccountExistsError;
}
