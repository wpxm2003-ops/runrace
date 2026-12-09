import { ApiError, toDisplayError } from "@/lib/api/apiError";
import { apiErrorTexts } from "@/lib/api/errorTexts";

/** 네이티브 Google 로그인 설정(SHA-1·google-services.json)이 맞지 않아 쓸 수 없을 때. 개발자용 안내는 콘솔에만 남긴다. */
export class GoogleSignInUnavailableError extends Error {
  constructor() {
    super("google_sign_in_unavailable");
    this.name = "GoogleSignInUnavailableError";
  }
}

const AUTH_CODE = /^auth\/[a-z0-9-]+$/;

/** Firebase 오류의 `auth/*` 코드. `code` 속성이 없으면 메시지(`Firebase: Error (auth/…).`)에서 찾는다. */
export function firebaseAuthCode(e: unknown): string | null {
  if (e && typeof e === "object" && "code" in e) {
    const code = String((e as { code: unknown }).code);
    if (AUTH_CODE.test(code)) return code;
  }
  return /\b(auth\/[a-z0-9-]+)/.exec(String(e))?.[1] ?? null;
}

/** fetch 자체가 실패했을 때 브라우저가 던지는 TypeError(Chrome·Safari·Firefox 문구). */
function isFetchFailure(e: unknown): boolean {
  return e instanceof TypeError && /failed to fetch|load failed|networkerror/i.test(e.message);
}

/**
 * 로그인 오류를 화면 문구로 바꾼다. Firebase `auth/*` 코드는 번역 문구로, 모르는 코드는
 * "로그인하지 못했어요 (auth/…)"로, 서버 응답(ApiError)은 공용 API 문구로 바꾼다.
 * `FirebaseError: …` 같은 원문이나 개발자용 안내가 그대로 화면에 나가지 않게 한다.
 */
export function toAuthDisplayError(e: unknown): string {
  const texts = apiErrorTexts();
  if (e instanceof ApiError) return toDisplayError(e) ?? texts.signInFailed;
  const code = firebaseAuthCode(e);
  if (code) return texts.authCodes[code] ?? texts.signInFailedCode(code);
  if (isFetchFailure(e)) return texts.networkError;
  return texts.signInFailed;
}
