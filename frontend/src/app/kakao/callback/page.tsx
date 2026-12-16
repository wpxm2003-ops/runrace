"use client";

import { useEffect, useRef, useState } from "react";
import {
  buildNativeKakaoCallbackUrl,
  completeKakaoLogin,
  consumeKakaoAttempt,
  isKakaoNative,
  isNativeKakaoOAuthState,
  kakaoRetryDestination,
  KAKAO_CALLBACK_TIMEOUT_MS,
  showKakaoAccountConflict,
} from "@/lib/kakaoAuth";
import { toAuthDisplayError } from "@/lib/authErrors";
import { nativeNavigate } from "@/lib/nativeNav";
import { Card } from "@/app/_components/ui/Card";
import { useLocale } from "@/lib/i18n";
import { firstWorkoutText } from "@/lib/i18n/firstWorkout";
import { track, setAnalyticsUser } from "@/lib/analytics";
import { auth } from "@/lib/firebase";
import { markLoggedIn } from "@/lib/AuthProvider";
import { useNativeBack } from "@/lib/useNativeBack";
import { cancelFirstUseLogin, completeFirstUseLogin, recordFirstUse } from "@/lib/firstUsePreferences";

export default function KakaoCallbackPage() {
  const { t, locale } = useLocale();
  const [status, setStatus] = useState<"working" | "committing" | "invalid" | "timeout" | "conflict">("working");
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  function cancel() {
    request.current?.abort();
    cancelFirstUseLogin();
    nativeNavigate("/", { replace: true });
  }
  useNativeBack(() => { if (status !== "committing") cancel(); }, status !== "conflict");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abandon = () => controller.abort();
    window.addEventListener("pagehide", abandon);

    // The effect's first setup may be cleaned up immediately in Strict Mode.
    void Promise.resolve().then(async () => {
      if (signal.aborted) return;
      const url = new URL(window.location.href);
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      const oauthError = url.searchParams.get("error");
      url.searchParams.delete("state");
      url.searchParams.delete("code");
      url.searchParams.delete("error");
      window.history.replaceState(window.history.state, "", url);
      if (isNativeKakaoOAuthState(state) && !isKakaoNative()) {
        window.location.href = buildNativeKakaoCallbackUrl({ code, error: oauthError, state });
        return;
      }

      const returnTo = consumeKakaoAttempt(state);
      if (!returnTo || oauthError || !code) {
        cancelFirstUseLogin();
        setStatus("invalid");
        return;
      }
      timer = setTimeout(() => {
        controller.abort();
        cancelFirstUseLogin();
        setStatus("timeout");
      }, KAKAO_CALLBACK_TIMEOUT_MS);
      try {
        const session = await completeKakaoLogin(code, signal, () => {
          clearTimeout(timer);
          setStatus("committing");
        });
        if (signal.aborted) return;
        const user = auth.currentUser;
        if (user) {
          completeFirstUseLogin(user, session?.createdAt, session?.newCredential);
          void setAnalyticsUser(user.uid);
          if (isKakaoNative()) {
            const created = Date.parse(user.metadata.creationTime ?? "");
            const lastSignIn = Date.parse(user.metadata.lastSignInTime ?? "");
            if (Math.abs(created - lastSignIn) < 10_000) void track("sign_up", { method: "kakao" });
          }
        }
        void track("login", { method: "kakao" });
        markLoggedIn();
        nativeNavigate(returnTo, { replace: true });
      } catch (failure) {
        if (signal.aborted) return;
        if (showKakaoAccountConflict(failure, returnTo)) {
          setStatus("conflict");
        } else {
          cancelFirstUseLogin();
          setError(toAuthDisplayError(failure));
          setStatus("invalid");
        }
      } finally {
        clearTimeout(timer);
      }
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("pagehide", abandon);
    };
  }, []);

  function retry() {
    recordFirstUse("LOGIN_RETRY_TAP");
    const query = new URLSearchParams({ highlight: "kakao", return: kakaoRetryDestination(), lang: locale });
    nativeNavigate(`/login?${query}`, { replace: true });
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-10">
      <Card padding="p-6" className="mx-auto w-full max-w-md text-center">
        {status === "working" || status === "committing" || status === "conflict" ? (
          <p role="status" className="text-sm text-zinc-600">{t.kakao_callback_processing}</p>
        ) : (
          <p role="alert" className="text-sm text-red-700">
            {status === "timeout" ? firstWorkoutText[locale].loginTimeout : error ?? t.kakao_callback_error}
          </p>
        )}
        {status === "invalid" || status === "timeout" ? (
          <button type="button" onClick={retry} className="mt-4 min-h-11 w-full rounded-xl bg-night px-3 py-2 text-sm font-bold text-white">
            {t.kakao_callback_retry}
          </button>
        ) : null}
        {status !== "conflict" && status !== "committing" ? (
          <button type="button" onClick={cancel} className="mt-2 min-h-11 w-full rounded-xl px-3 py-2 text-sm font-semibold text-ink">
            {t.cancel}
          </button>
        ) : null}
      </Card>
    </div>
  );
}
