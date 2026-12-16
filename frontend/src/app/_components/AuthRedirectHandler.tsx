"use client";

import { useEffect, useRef } from "react";
import { getRedirectResult } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { syncBackendLogin } from "@/lib/api";
import { isAccountExistsError, StaleAuthError } from "@/lib/api/apiError";
import { showAccountConflict } from "@/lib/accountConflict";
import {
  LOGIN_RETURN_KEY,
  LOGIN_PENDING_KEY,
  OAUTH_REDIRECT_FAILED_KEY,
  safeReturnPath,
} from "@/lib/authLogin";
import { markLoggedIn } from "@/lib/AuthProvider";
import { nativeNavigate } from "@/lib/nativeNav";
import { track, setAnalyticsUser } from "@/lib/analytics";
import { cancelFirstUseLogin, completeFirstUseLogin, isFirstUseNewCredential } from "@/lib/firstUsePreferences";

/**
 * Google redirect 로그인은 /login 이 아닌 URL로 돌아올 수 있어 앱 전역에서 1회 처리
 */
export function AuthRedirectHandler() {
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;

    (async () => {
      const pending = sessionStorage.getItem(LOGIN_PENDING_KEY) === "1";
      try {
        const cred = await getRedirectResult(auth);
        const user = cred?.user ?? (pending ? auth.currentUser : null);
        if (!user) {
          if (pending) {
            cancelFirstUseLogin();
            sessionStorage.setItem(OAUTH_REDIRECT_FAILED_KEY, "1");
            sessionStorage.removeItem(LOGIN_PENDING_KEY);
          }
          return;
        }

        sessionStorage.removeItem(LOGIN_PENDING_KEY);
        markLoggedIn();
        try {
          const session = await syncBackendLogin(user);
          completeFirstUseLogin(user, session?.createdAt, isFirstUseNewCredential(cred));
        } catch (e) {
          // 기다리는 사이 로그아웃·계정 전환이 있었다 — 이 로그인 결과는 버린다(실패 안내도 하지 않는다).
          if (e instanceof StaleAuthError) {
            cancelFirstUseLogin();
            return;
          }
          if (!isAccountExistsError(e)) throw e;
          // 같은 이메일의 다른 방식 계정 — 안내 창에서 "원래 방법"·"새 계정"을 고르게 한다.
          const saved = sessionStorage.getItem(LOGIN_RETURN_KEY);
          sessionStorage.removeItem(LOGIN_RETURN_KEY);
          showAccountConflict({
            kind: "firebase",
            providers: e.providers,
            returnTo: safeReturnPath(saved) || "/",
          }, { replace: true });
          return;
        }
        void setAnalyticsUser(user.uid);
        const created = user.metadata.creationTime ? new Date(user.metadata.creationTime).getTime() : 0;
        const lastSignIn = user.metadata.lastSignInTime ? new Date(user.metadata.lastSignInTime).getTime() : 0;
        if (Math.abs(created - lastSignIn) < 10_000) void track("sign_up", { method: "google" });
        void track("login", { method: "google" });

        const saved = sessionStorage.getItem(LOGIN_RETURN_KEY);
        sessionStorage.removeItem(LOGIN_RETURN_KEY);
        nativeNavigate(safeReturnPath(saved) || "/");
      } catch (e) {
        cancelFirstUseLogin();
        console.error("OAuth redirect login failed", e);
        sessionStorage.removeItem(LOGIN_PENDING_KEY);
        if (pending) sessionStorage.setItem(OAUTH_REDIRECT_FAILED_KEY, "1");
      }
    })();
  }, []);

  return null;
}
