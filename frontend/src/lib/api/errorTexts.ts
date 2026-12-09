import { en } from "@/lib/i18n/locales/en";
import type { Translations } from "@/lib/i18n/translationTypes";

/**
 * API 계층이 사용자에게 직접 보여주는 문구의 단일 출처.
 *
 * <p>`apiError.ts`·`client.ts`는 React 밖의 평범한 모듈이라 `useLocale()`을 쓸 수 없다.
 * 그래서 예전에는 한국어 문장이 그대로 박혀 있었고, 어떤 언어를 쓰든 서버 오류·네트워크
 * 오류·인증 만료 문구만 한국어로 떴다. 로케일 프로바이더가 마운트·언어 변경 시
 * {@link setApiErrorTexts}로 현재 언어의 문구를 등록하면 그 뒤 호출부터 반영된다.
 *
 * <p>기본값은 영어다 — 등록 전(SSR·프로바이더 밖)에 노출되더라도 특정 언어 사용자에게만
 * 유리하지 않도록 중립을 택했다.
 */
export type ApiErrorTexts = {
  /** 5xx — 서버에 닿았지만 처리하지 못했다. */
  serverError: string;
  /** fetch 자체가 실패했다(오프라인·DNS·CORS 등). */
  networkError: string;
  /** 인증이 없거나 만료됐다. */
  loginRequired: string;
  /** 모르는 4xx — 원문(JSON 본문) 대신 코드만 괄호로 붙인 일반 문구. */
  /** 모르는 코드·코드 없는 4xx — 서버 코드는 화면에 내지 않는다(오류 보고로만 남는다). */
  requestFailed: string;
  /** `*_not_found` 코드 공용 문구. */
  notFound: string;
  /** 서버 `error` 코드 → 문구. 화면마다 따로 매핑하지 않은 코드가 여기로 떨어진다. */
  codes: Readonly<Record<string, string>>;
  /** 로그인 실패(원인을 특정할 수 없을 때). */
  signInFailed: string;
  /** 모르는 Firebase `auth/*` 코드 — 코드만 괄호로 붙인다. */
  signInFailedCode: (code: string) => string;
  /** Firebase `auth/*` 코드 → 문구. */
  authCodes: Readonly<Record<string, string>>;
};

/** 사전 하나로 API 오류 문구 묶음을 만든다(로케일 프로바이더와 기본값이 같은 규칙을 쓰도록). */
export function apiErrorTextsFor(t: Translations): ApiErrorTexts {
  const forbidden = t.api_err_forbidden;
  const badRequest = t.api_err_bad_request;
  return {
    serverError: t.api_err_server,
    networkError: t.api_err_network,
    loginRequired: t.api_err_login_required,
    requestFailed: t.api_err_request_failed,
    notFound: t.api_err_not_found,
    codes: {
      unauthenticated: t.api_err_login_required,
      not_found: t.api_err_not_found,
      forbidden,
      not_leader: forbidden,
      not_creator: forbidden,
      not_member: forbidden,
      not_a_member: forbidden,
      not_participant: forbidden,
      not_crew_member: forbidden,
      conflict: t.api_err_conflict,
      malformed_request: badRequest,
      missing_parameter: badRequest,
      invalid_parameter: badRequest,
      invalid_date_format: badRequest,
      method_not_allowed: badRequest,
      unsupported_media_type: badRequest,
      upload_too_large: t.upload_too_large,
      room_full: t.race_err_room_full,
      already_member: t.race_err_already_member,
      already_voted: t.api_err_already_voted,
      max_members_too_small: t.api_err_max_members_too_small,
      race_not_in_progress: t.api_err_race_not_in_progress,
      kakao_auth_failed: t.kakao_callback_error,
      kakao_token_exchange_failed: t.kakao_callback_error,
      kakao_userinfo_failed: t.kakao_callback_error,
      kakao_not_configured: t.kakao_callback_error,
    },
    signInFailed: t.login_err_failed,
    signInFailedCode: t.login_err_failed_code,
    authCodes: {
      "auth/network-request-failed": t.api_err_network,
      "auth/too-many-requests": t.login_err_too_many,
      "auth/user-disabled": t.login_err_user_disabled,
      "auth/web-storage-unsupported": t.login_err_unsupported_browser,
      "auth/operation-not-supported-in-this-environment": t.login_err_unsupported_browser,
    },
  };
}

const DEFAULTS: ApiErrorTexts = apiErrorTextsFor(en);

let current: ApiErrorTexts = DEFAULTS;

export function setApiErrorTexts(next: ApiErrorTexts): void {
  current = next;
}

export function apiErrorTexts(): ApiErrorTexts {
  return current;
}
