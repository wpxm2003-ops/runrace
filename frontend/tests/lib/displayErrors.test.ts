import { afterEach, describe, expect, it } from "vitest";
import {
  AccountExistsError,
  ApiError,
  apiErrorCode,
  fetchErrorMessage,
  firstErrorMessage,
  toDisplayError,
} from "@/lib/api/apiError";
import { apiErrorTextsFor, setApiErrorTexts } from "@/lib/api/errorTexts";
import { GoogleSignInUnavailableError, firebaseAuthCode, toAuthDisplayError } from "@/lib/authErrors";
import { translations } from "@/lib/i18n/translations";

const { ko, en, ja } = translations;

function jsonError(status: number, code: string): ApiError {
  return new ApiError(status, `API ${status}: {"error":"${code}","requestId":"req-123"}`);
}

/** firebase/auth의 FirebaseError와 같은 모양(code 속성 + 원문 메시지). */
function firebaseError(code: string): Error & { code: string } {
  const e = new Error(`Firebase: Error (${code}).`) as Error & { code: string };
  e.name = "FirebaseError";
  e.code = code;
  return e;
}

afterEach(() => setApiErrorTexts(apiErrorTextsFor(en)));

describe("toDisplayError", () => {
  it("keeps the server, network and sign-in messages", () => {
    setApiErrorTexts(apiErrorTextsFor(ko));
    expect(toDisplayError(new ApiError(503, "API 503: oops"))).toBe(ko.api_err_server);
    expect(toDisplayError(new TypeError("Failed to fetch"))).toBe(ko.api_err_network);
    expect(toDisplayError(new ApiError(401, ko.api_err_login_required))).toBe(ko.api_err_login_required);
    expect(
      toDisplayError(new ApiError(401, `API 401: {"error":"invalid_token"} (${ko.api_err_login_required})`)),
    ).toBe(ko.api_err_login_required);
    expect(toDisplayError(null)).toBeNull();
  });

  it("translates known 4xx error codes", () => {
    setApiErrorTexts(apiErrorTextsFor(ko));
    expect(toDisplayError(jsonError(409, "conflict"))).toBe(ko.api_err_conflict);
    expect(toDisplayError(jsonError(403, "forbidden"))).toBe(ko.api_err_forbidden);
    expect(toDisplayError(jsonError(400, "malformed_request"))).toBe(ko.api_err_bad_request);
    expect(toDisplayError(jsonError(413, "upload_too_large"))).toBe(ko.upload_too_large);
    expect(toDisplayError(jsonError(404, "shoe_not_found"))).toBe(ko.api_err_not_found);
    expect(toDisplayError(jsonError(400, "kakao_auth_failed"))).toBe(ko.kakao_callback_error);
  });

  it("translates common race and vote codes", () => {
    setApiErrorTexts(apiErrorTextsFor(ja));
    expect(toDisplayError(jsonError(409, "room_full"))).toBe(ja.race_err_room_full);
    expect(toDisplayError(jsonError(400, "already_voted"))).toBe(ja.api_err_already_voted);
    expect(toDisplayError(jsonError(400, "max_members_too_small"))).toBe(ja.api_err_max_members_too_small);
    expect(toDisplayError(jsonError(409, "race_not_in_progress"))).toBe(ja.api_err_race_not_in_progress);
  });

  it("shows a localized message without the raw JSON or the server code for unknown codes", () => {
    setApiErrorTexts(apiErrorTextsFor(ko));
    const ko409 = toDisplayError(jsonError(409, "shoe_limit_reached"));
    expect(ko409).toBe(ko.api_err_request_failed);

    setApiErrorTexts(apiErrorTextsFor(en));
    const en409 = toDisplayError(jsonError(409, "shoe_limit_reached"));
    expect(en409).toBe(en.api_err_request_failed);
    for (const text of [ko409, en409]) {
      expect(text).not.toMatch(/[{}"]|requestId|ApiError|API 409|shoe_limit_reached/);
    }
  });

  it("uses the same message when the body has no code", () => {
    expect(toDisplayError(new ApiError(404, "API 404: HTTP 404"))).toBe(en.api_err_request_failed);
    expect(toDisplayError(new ApiError(400, "API 400: <html>bad</html> with spaces"))).toBe(
      en.api_err_request_failed,
    );
    expect(toDisplayError(new AccountExistsError(["google"], null))).toBe(en.api_err_request_failed);
  });

  it("uses the friendly not-found text through fetchErrorMessage", () => {
    expect(fetchErrorMessage(jsonError(404, "workout_not_found"), "gone")).toBe("gone");
  });
});

describe("apiErrorCode", () => {
  it("reads the error field from JSON bodies and bare codes", () => {
    expect(apiErrorCode(jsonError(409, "crew_full"))).toBe("crew_full");
    expect(apiErrorCode(new ApiError(401, 'API 401: {"error":"invalid_token"} (Please sign in.)'))).toBe(
      "invalid_token",
    );
    expect(apiErrorCode(new ApiError(409, "API 409: account_exists_other_provider"))).toBe(
      "account_exists_other_provider",
    );
    expect(apiErrorCode(new ApiError(400, "API 400: Bad Request"))).toBeNull();
    expect(apiErrorCode(new ApiError(400, 'API 400: {"error":"<script>"}'))).toBeNull();
  });
});

describe("firstErrorMessage", () => {
  it("passes prepared messages through and converts raw errors", () => {
    expect(firstErrorMessage(null, "already translated", jsonError(409, "conflict"))).toBe("already translated");
    expect(firstErrorMessage(undefined, jsonError(409, "conflict"))).toBe(en.api_err_conflict);
    expect(firstErrorMessage(null, undefined)).toBeNull();
  });
});

describe("toAuthDisplayError", () => {
  it("maps Firebase auth codes to translated messages", () => {
    setApiErrorTexts(apiErrorTextsFor(ko));
    expect(toAuthDisplayError(firebaseError("auth/network-request-failed"))).toBe(ko.api_err_network);
    expect(toAuthDisplayError(firebaseError("auth/too-many-requests"))).toBe(ko.login_err_too_many);
    expect(toAuthDisplayError(firebaseError("auth/user-disabled"))).toBe(ko.login_err_user_disabled);
  });

  it("wraps unknown auth codes without the Firebase prefix", () => {
    setApiErrorTexts(apiErrorTextsFor(en));
    const text = toAuthDisplayError(firebaseError("auth/internal-error"));
    expect(text).toBe("Couldn't sign you in (auth/internal-error)");
    expect(text).not.toMatch(/FirebaseError|Firebase:/);
  });

  it("finds the code in the message when the error has no code property", () => {
    expect(firebaseAuthCode(new Error("FirebaseError: Firebase: Error (auth/invalid-credential)."))).toBe(
      "auth/invalid-credential",
    );
  });

  it("uses API messages for server errors and a generic message otherwise", () => {
    setApiErrorTexts(apiErrorTextsFor(ko));
    expect(toAuthDisplayError(jsonError(400, "kakao_auth_failed"))).toBe(ko.kakao_callback_error);
    expect(toAuthDisplayError(new ApiError(502, "API 502: x"))).toBe(ko.api_err_server);
    expect(toAuthDisplayError(new TypeError("Failed to fetch"))).toBe(ko.api_err_network);
    expect(toAuthDisplayError(new Error("12501: "))).toBe(ko.login_err_failed);
  });

  it("never shows the native Google setup instructions", () => {
    setApiErrorTexts(apiErrorTextsFor(en));
    const text = toAuthDisplayError(new GoogleSignInUnavailableError());
    expect(text).toBe(en.login_err_failed);
    expect(text).not.toMatch(/SHA-1|google-services|[가-힣]/);
  });
});
