import { auth } from "./firebase";
import { exchangeFirebaseTokenForJwt } from "./api/client";
import { ApiError } from "./api/apiError";
import { logout } from "./auth";
import { markLoggedIn } from "./AuthProvider";
import { nativeNavigate } from "./nativeNav";
import { setAnalyticsUser, track } from "./analytics";
import { cancelKakaoPendingSignup, completeKakaoNewAccount } from "./kakaoAuth";
import { cancelFirstUseLogin, completeFirstUseLogin } from "./firstUsePreferences";
import {
  clearAccountConflict,
  loginUrlForOriginalMethod,
  type AccountConflict,
} from "./accountConflict";

/**
 * "원래 방법으로 로그인" — 지금 로그인 세션을 정리하고(구글: Firebase 로그아웃, 카카오: 보류 가입
 * 폐기) 기존 계정의 방법 버튼을 강조한 로그인 화면으로 간다. 로그아웃이 실패하면 false.
 */
export async function continueWithOriginalMethod(conflict: AccountConflict): Promise<boolean> {
  cancelFirstUseLogin();
  const loginUrl = loginUrlForOriginalMethod(conflict);
  if (conflict.kind === "kakao") {
    await cancelKakaoPendingSignup(conflict.pendingSignupToken);
  } else if (auth.currentUser) {
    // logout이 성공하면 loginUrl로 이동까지 한다.
    const result = await logout({ redirectTo: loginUrl });
    if (result !== "done") return false;
    clearAccountConflict();
    return true;
  }
  clearAccountConflict();
  nativeNavigate(loginUrl, { replace: true });
  return true;
}

/**
 * "새 계정으로 시작" — 같은 이메일 계정이 하나 더 생긴다.
 * 구글: 이미 된 Firebase 로그인으로 표시를 붙여 다시 교환한다. 카카오: 보류 가입 토큰(1회용)으로 잇는다.
 * 실패하면 던진다(안내 창은 그대로 두고 오류를 보여 준다).
 */
export async function startNewAccount(conflict: AccountConflict): Promise<void> {
  let method: "google" | "kakao";
  let session: { createdAt?: string } | undefined;
  if (conflict.kind === "kakao") {
    session = await completeKakaoNewAccount(conflict.pendingSignupToken);
    method = "kakao";
  } else {
    const user = auth.currentUser;
    if (!user) throw new ApiError(401, "API 401: no_firebase_user");
    session = await exchangeFirebaseTokenForJwt(user, false, undefined, { createNewAccount: true });
    method = "google";
  }
  markLoggedIn();
  const uid = auth.currentUser?.uid;
  if (auth.currentUser) completeFirstUseLogin(auth.currentUser, session?.createdAt, true);
  if (uid) void setAnalyticsUser(uid);
  void track("sign_up", { method });
  void track("login", { method });
  // 이동을 먼저 하고 안내 상태를 지운다 — 로그인 화면이 "로그인됨"을 보고 따로 이동하지 않게.
  nativeNavigate(conflict.returnTo || "/", { replace: true });
  clearAccountConflict();
}

/** 카카오 보류 가입 토큰이 만료·사용됨으로 거절됐는지(다시 로그인해야 한다). */
export function isPendingSignupExpired(err: unknown): boolean {
  return err instanceof ApiError && err.status === 400 && err.message.includes("pending_signup_invalid");
}
