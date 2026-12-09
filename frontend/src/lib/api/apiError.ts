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
 * 이미 만든 문구(문자열)는 그대로, 에러 객체는 {@link toDisplayError}로 바꾼다 — 원문을 내보이지 않게.
 */
export function firstErrorMessage(...errors: unknown[]): string | null {
  for (const e of errors) {
    if (e == null) continue;
    return typeof e === "string" ? e : toDisplayError(e);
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

/** 화면에 괄호로 붙여도 되는 코드 모양(영문·숫자·`_`·`-`·`.`·`/`, 64자 이하). */
const DISPLAYABLE_CODE = /^[A-Za-z0-9_./-]{1,64}$/;

/**
 * 오류 메시지(`API 409: {"error":"crew_full","requestId":"…"}` 등)에서 서버 `error` 코드를 꺼낸다.
 * JSON 본문이 아니면 본문 전체가 코드 모양일 때만(`API 409: account_exists_other_provider`) 코드로 본다.
 */
export function apiErrorCode(err: unknown): string | null {
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : null;
  if (!message) return null;
  const body = (/^API \d{3}:\s*([\s\S]*)$/.exec(message)?.[1] ?? message).trim();
  if (body.startsWith("{")) {
    try {
      const data = JSON.parse(body) as { error?: unknown };
      if (typeof data?.error === "string" && DISPLAYABLE_CODE.test(data.error)) return data.error;
    } catch {
      // 401 문구처럼 JSON 뒤에 덧붙인 글이 있으면 파싱이 실패한다 — 아래에서 키만 찾는다.
    }
    const found = /"error"\s*:\s*"([^"]+)"/.exec(body)?.[1];
    return found && DISPLAYABLE_CODE.test(found) ? found : null;
  }
  return /^[a-z][a-z0-9_]*$/.test(body) && body.length <= 64 ? body : null;
}

/**
 * 에러를 사용자에게 보여줄 문자열로 변환. 없으면 null.
 * 5xx → 서버 오류 문구, 401 → 로그인 필요 문구, 그 밖의 4xx → 아는 `error` 코드면 번역 문구,
 * 모르면 "요청을 처리하지 못했어요 (코드)" — 응답 원문(JSON)은 내보이지 않는다. 그 밖의 실패 → 네트워크 문구.
 * 문구는 로케일별로 등록된다({@link apiErrorTexts}).
 */
export function toDisplayError(err: unknown): string | null {
  if (err == null) return null;
  const texts = apiErrorTexts();
  if (err instanceof ApiError) {
    if (err.status >= 500) return texts.serverError;
    if (err.status === 401) return texts.loginRequired;
    const code = apiErrorCode(err);
    if (!code) return texts.requestFailed(String(err.status));
    return (
      texts.codes[code] ??
      (code.endsWith("_not_found") ? texts.notFound : texts.requestFailed(code))
    );
  }
  return texts.networkError;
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
