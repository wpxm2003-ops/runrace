"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import {
  getAccountConflict,
  subscribeAccountConflict,
  type AccountConflict,
} from "@/lib/accountConflict";
import {
  continueWithOriginalMethod,
  isPendingSignupExpired,
  startNewAccount,
} from "@/lib/accountConflictActions";
import { useLocale } from "@/lib/i18n";
import type { Translations } from "@/lib/i18n/translationTypes";
import { useNativeBack } from "@/lib/useNativeBack";

function providerLabel(t: Translations, provider: string): string {
  if (provider === "google") return t.account_conflict_provider_google;
  if (provider === "kakao") return t.account_conflict_provider_kakao;
  return t.account_conflict_provider_other;
}

/** 기존 로그인 방식 이름들 — 같은 이름은 한 번만, 없으면 "다른 방법". */
export function providerLabels(t: Translations, providers: string[]): string {
  const labels = [...new Set(providers.map((p) => providerLabel(t, p)))];
  return labels.length ? labels.join("/") : t.account_conflict_provider_other;
}

/**
 * 같은 이메일의 다른 로그인 방식 계정 안내 창. AppShell에 한 번 붙어, 로그인 화면·카카오 콜백·
 * 앱 딥링크 복귀·일반 API 요청 어디서 409를 받든 같은 창을 띄운다.
 */
export function AccountConflictDialog() {
  const conflict = useSyncExternalStore(subscribeAccountConflict, getAccountConflict, () => null);
  if (!conflict) return null;
  // 상황이 바뀌면(다른 안내) 진행 상태·오류를 새로 시작한다.
  return <ConflictDialogBody key={conflictKey(conflict)} conflict={conflict} />;
}

function conflictKey(c: AccountConflict): string {
  return c.kind === "kakao" ? `kakao:${c.pendingSignupToken}` : `firebase:${c.providers.join(",")}`;
}

function ConflictDialogBody({ conflict }: { conflict: AccountConflict }) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // busy는 리렌더 뒤에야 보인다 — 백을 빠르게 두 번 누르면 같은 렌더의 onBack이 두 번 불리므로 ref로도 막는다.
  const inFlightRef = useRef(false);

  async function goOriginal() {
    if (busy || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const ok = await continueWithOriginalMethod(conflict);
      if (!ok) setError(t.account_conflict_failed);
    } catch {
      setError(t.account_conflict_failed);
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  async function createNew() {
    if (busy || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await startNewAccount(conflict);
    } catch (e) {
      setError(isPendingSignupExpired(e) ? t.account_conflict_expired : t.account_conflict_failed);
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  // 백버튼은 고르지 않고 떠나는 것 — 계정을 만들지 않는 쪽(원래 방법)으로 정리한다.
  // 실패·진행 중이면 창이 남고 인터셉터도 남으므로 다음 백은 다시 여기로 온다(아래 화면으로 새지 않는다).
  useNativeBack(() => void goOriginal());

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/45 px-6 backdrop-blur-[2px]"
      role="presentation"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="account-conflict-title"
        aria-describedby="account-conflict-message"
        className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl"
      >
        <h2 id="account-conflict-title" className="text-base font-semibold text-zinc-900">
          {t.account_conflict_title}
        </h2>
        <p id="account-conflict-message" className="mt-2 text-sm leading-relaxed text-zinc-600">
          {t.account_conflict_message(providerLabels(t, conflict.providers))}
        </p>
        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        )}
        <div className="mt-6 flex flex-col gap-3">
          <button
            type="button"
            onClick={goOriginal}
            disabled={busy}
            className="h-11 w-full rounded-xl bg-zinc-900 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            {t.account_conflict_use_original}
          </button>
          <button
            type="button"
            onClick={createNew}
            disabled={busy}
            className="h-11 w-full rounded-xl border border-zinc-200 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
          >
            {t.account_conflict_create_new}
          </button>
        </div>
      </div>
    </div>
  );
}
