"use client";

import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { GoogleAuthProvider, signInWithRedirect, type UserCredential } from "firebase/auth";
import { useSearchParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import { syncBackendLogin } from "@/lib/api";
import { isAccountExistsError, StaleAuthError } from "@/lib/api/apiError";
import {
  getAccountConflict,
  showAccountConflict,
  subscribeAccountConflict,
} from "@/lib/accountConflict";
import {
  LOGIN_PENDING_KEY,
  OAUTH_REDIRECT_FAILED_KEY,
  buildLoginPageUrl,
  canOAuthRedirectFallback,
  isInAppBrowser,
  isKakaoTalkInAppBrowser,
  isPopupBlockedError,
  isPopupClosedByUser,
  loginReturnPath,
  openInExternalBrowser,
  prepareOAuthRedirect,
} from "@/lib/authLogin";
import { toAuthDisplayError } from "@/lib/authErrors";
import { nativeNavigate } from "@/lib/nativeNav";
import { Card } from "@/app/_components/ui/Card";
import { signInWithGoogleApp } from "@/lib/nativeGoogleSignIn";
import { track, setAnalyticsUser } from "@/lib/analytics";
import { markLoggedIn } from "@/lib/AuthProvider";
import { useLocale } from "@/lib/i18n";
import { LOCALE_PARAM } from "@/lib/i18n/localeEntry";
import { isKakaoNative, startKakaoLogin } from "@/lib/kakaoAuth";
import { useAuthUser } from "@/lib/useAuthUser";
import { FirstUseConsent } from "@/app/_components/FirstUseConsent";
import { beginFirstUseLogin, cancelFirstUseLogin, completeFirstUseLogin, isFirstUseNewCredential, recordFirstUse } from "@/lib/firstUsePreferences";

/**
 * 팝업 차단은 호출부에서 이미 걸러진 뒤 들어온다. 예전에는 여기서 /popup|blocked|closed/로
 * 다시 훑어, isPopupBlockedError가 일부러 제외한 "사용자가 직접 닫음"까지 차단으로 취급해
 * 정반대 안내를 띄웠다. 직접 닫은 것은 오류가 아니므로 배너를 내지 않는다.
 */
function toSignInErrorMessage(e: unknown, popupBlockedMsg: string): string | null {
  if (isPopupBlockedError(e)) return popupBlockedMsg;
  if (isPopupClosedByUser(e)) return null;
  return toAuthDisplayError(e);
}

function LoginContent() {
  const searchParams = useSearchParams();
  const { locale, localeSource, t } = useLocale();
  const returnLocale = localeSource === "user" || (localeSource !== "initial" && searchParams.get(LOCALE_PARAM) === locale)
    ? locale
    : undefined;
  const returnTo = loginReturnPath(searchParams.get("return"), returnLocale);
  // 로그인 뒤 갈 곳: 돌아갈 곳(대결 초대 링크 → 그 레이스 상세)이 있으면 거기, 없으면 내 정보.
  // 예전에는 항상 /my로 보내 레이스로 돌아가기 전에 /my가 잠깐 보였다.
  const destination = returnTo === "/" ? "/my" : returnTo;
  // 같은 이메일 안내에서 "원래 방법으로 로그인"을 고르고 돌아오면 그 방법 버튼을 강조한다.
  const highlight = searchParams.get("highlight");
  const highlightGoogle = highlight === "google";
  const highlightKakao = highlight === "kakao";
  // 같은 이메일 안내 창이 떠 있는 동안에는 Firebase 사용자가 있어도 이동하지 않는다(서버 계정이 아직 없다).
  const conflict = useSyncExternalStore(subscribeAccountConflict, getAccountConflict, () => null);
  const [error, setError] = useState<string | null>(null);
  const [inAppHint, setInAppHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kakaoBusy, setKakaoBusy] = useState(false);
  const inApp = isInAppBrowser();
  const kakaoTalkInApp = isKakaoTalkInAppBrowser();
  const { user } = useAuthUser();
  // 이 화면에서 로그인을 진행 중이면 true. 그동안 user가 채워져도 effect는 이동하지 않고,
  // 백엔드 동기화가 끝난 뒤 completeBackendLogin이 한 번만 이동한다(중복 이동·동기화 전 이동 방지).
  const signingInRef = useRef(false);

  async function signInKakao() {
    if (signingInRef.current) return;
    recordFirstUse("LOGIN_KAKAO_TAP");
    beginFirstUseLogin();
    signingInRef.current = true;
    setKakaoBusy(true);
    setError(null);
    try {
      await startKakaoLogin(returnTo);
      if (!isKakaoNative()) return;
    } catch (failure) {
      cancelFirstUseLogin();
      setError(toAuthDisplayError(failure));
    }
    signingInRef.current = false;
    setKakaoBusy(false);
  }

  useEffect(() => {
    // 이미 로그인한 채로 들어왔으면(리다이렉트 복귀 포함) 돌아갈 곳으로 보낸다.
    if (user && !signingInRef.current && !conflict) {
      nativeNavigate(destination, { replace: true });
    }
  }, [user, destination, conflict]);

  useEffect(() => {
    if (sessionStorage.getItem(OAUTH_REDIRECT_FAILED_KEY)) {
      sessionStorage.removeItem(OAUTH_REDIRECT_FAILED_KEY);
      setError(t.login_popup_blocked);
    }
  }, [t.login_popup_blocked]);

  async function completeBackendLogin(credential: UserCredential) {
    const { user } = credential;
    const session = await syncBackendLogin(user);
    completeFirstUseLogin(user, session?.createdAt, isFirstUseNewCredential(credential));
    void setAnalyticsUser(user.uid);
    const created = user.metadata.creationTime ? new Date(user.metadata.creationTime).getTime() : 0;
    const lastSignIn = user.metadata.lastSignInTime ? new Date(user.metadata.lastSignInTime).getTime() : 0;
    if (Math.abs(created - lastSignIn) < 10_000) void track("sign_up", { method: "google" });
    void track("login", { method: "google" });
    nativeNavigate(destination, { replace: true });
  }

  async function handleOpenExternalBrowser() {
    setError(null);
    setInAppHint(null);
    const method = await openInExternalBrowser(buildLoginPageUrl(returnTo, locale), t.login_inapp_copy_prompt);
    if (method === "copy") setInAppHint(t.login_inapp_url_copied);
  }

  async function signInGoogle() {
    if (signingInRef.current) return;
    setError(null);
    if (inApp) { setError(t.login_inapp_message); return; }
    recordFirstUse("LOGIN_GOOGLE_TAP");
    beginFirstUseLogin();
    setBusy(true);
    signingInRef.current = true;
    let redirecting = false;
    let navigated = false;
    try {
      const cred = await signInWithGoogleApp();
      markLoggedIn(); // 페이지 이동 전에 플래그 세팅 → 다음 페이지 redirect 차단
      await completeBackendLogin(cred);
      navigated = true;
    } catch (e) {
      if (isPopupBlockedError(e)) {
        if (!canOAuthRedirectFallback()) {
          cancelFirstUseLogin();
          setError(t.login_popup_blocked);
          sessionStorage.removeItem(LOGIN_PENDING_KEY);
          return;
        }
        redirecting = true;
        prepareOAuthRedirect(returnTo);
        await signInWithRedirect(auth, new GoogleAuthProvider());
        return;
      }
      if (e instanceof StaleAuthError) {
        cancelFirstUseLogin();
        // 기다리는 사이 다른 탭에서 로그아웃·계정 전환이 있었다 — 이 로그인 결과는 버린다(오류도 띄우지 않는다).
        sessionStorage.removeItem(LOGIN_PENDING_KEY);
        return;
      }
      if (isAccountExistsError(e)) {
        // 같은 이메일의 다른 방식 계정 — 안내 창이 "원래 방법"·"새 계정" 이후 이동을 맡는다.
        showAccountConflict(
          { kind: "firebase", providers: e.providers, returnTo: destination },
          { replace: true },
        );
        return;
      }
      setError(toSignInErrorMessage(e, t.login_popup_blocked));
      cancelFirstUseLogin();
      sessionStorage.removeItem(LOGIN_PENDING_KEY);
    } finally {
      // 안내 창이 떠 있으면 그 결정이 이동을 맡으므로 진행 중 표시를 풀지 않는다.
      if (!navigated && !getAccountConflict()) signingInRef.current = false;
      if (!redirecting) setBusy(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-10">
      <Card padding="p-6" className="mx-auto w-full max-w-md">
        <h1 className="text-xl font-semibold">{t.login_headline}</h1>
        <p className="mt-2 text-sm text-zinc-600">{t.login_desc}</p>

        {inApp && !kakaoTalkInApp && (
          <div className="mt-4 space-y-2">
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {t.login_inapp_message}
            </p>
            {inAppHint && (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{inAppHint}</p>
            )}
            <button
              type="button"
              onClick={handleOpenExternalBrowser}
              className="h-11 w-full rounded-xl border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50"
            >
              {t.login_inapp_open_browser}
            </button>
          </div>
        )}
        {error && (
          <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
        )}
        {(highlightGoogle || highlightKakao) && (
          <p className="mt-4 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900" data-testid="login-highlight-hint">
            {highlightGoogle ? t.login_highlight_google : t.login_highlight_kakao}
          </p>
        )}

        <FirstUseConsent compact />
        <div className="mt-6 space-y-3">
          {!kakaoTalkInApp && (
          <button
            type="button"
            onClick={signInGoogle}
            disabled={busy || kakaoBusy || inApp}
            data-highlighted={highlightGoogle || undefined}
            className={`flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white text-sm font-medium text-zinc-800 shadow-sm hover:bg-zinc-50 disabled:opacity-50${highlightGoogle ? " ring-2 ring-blue-500 ring-offset-2" : ""}`}
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            {busy ? t.login_busy : t.login_google}
          </button>
          )}
          <button
            type="button"
            onClick={() => void signInKakao()}
            // Google OAuth만 인앱 브라우저에서 차단된다. 카카오 OAuth는 카카오톡
            // 인앱에서도 로그인 흐름을 처리할 수 있으므로 계속 제공한다.
            disabled={busy || kakaoBusy}
            data-highlighted={highlightKakao || undefined}
            className={`flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#FEE500] text-sm font-medium text-[#191919] shadow-sm hover:brightness-95 disabled:opacity-50${highlightKakao ? " ring-2 ring-blue-500 ring-offset-2" : ""}`}
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden fill="currentColor">
              <path d="M12 3C6.477 3 2 6.477 2 10.5c0 2.543 1.493 4.77 3.75 6.117l-.96 3.573a.25.25 0 0 0 .37.277L9.5 18.13A11.6 11.6 0 0 0 12 18c5.523 0 10-3.477 10-7.5S17.523 3 12 3z" />
            </svg>
            {t.login_kakao}
          </button>
        </div>
      </Card>
    </div>
  );
}

function LoginFallback() {
  const { t } = useLocale();
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-10">
      <p className="text-sm text-zinc-500">{t.loading}</p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginContent />
    </Suspense>
  );
}
