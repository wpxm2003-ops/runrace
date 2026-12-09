"use client";

import { useEffect, useRef } from "react";
import { useMe } from "@/lib/api";
import { updatePreferences } from "@/lib/api/auth";
import { invalidateNsmWeeklyProgress } from "@/lib/api/trainingHooks";
import { useLocale } from "@/lib/i18n";
import { accountLocaleToAdopt, shouldSyncLocaleToServer } from "@/lib/i18n/localeSource";
import { localeEntryConfig } from "@/lib/i18n/localeEntry";
import { useAuthUser } from "@/lib/useAuthUser";

/**
 * 로그인 사용자의 주력 언어(users.lang_cd)를 현재 UI 언어와 동기화한다.
 * 서버가 푸시 알림을 수신자 언어로 보낼 때 이 값을 사용한다. best-effort.
 */
export function LanguageSync() {
  const { user } = useAuthUser();
  const { locale, localeSource, adoptAccountLocale } = useLocale();
  // 전역 mutate는 커스텀 provider 캐시에 닿지 않으므로, 훅에 바인딩된 mutate로 갱신한다.
  const { data: me, mutate: mutateMe } = useMe(user);
  const syncingRef = useRef(false);

  // 화면 언어가 기본값(영어)뿐이면 계정 언어를 따른다 — 기기 언어가 미지원인 기존 ko 계정이 영어로 바뀌지 않게.
  useEffect(() => {
    if (!user || !me) return;
    const next = accountLocaleToAdopt(localeSource, locale, me.langCd, localeEntryConfig.codes);
    if (next) adoptAccountLocale(next);
  }, [user, me, locale, localeSource, adoptAccountLocale]);

  useEffect(() => {
    if (!user || !me) return;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const shouldSyncLanguage = shouldSyncLocaleToServer(localeSource) && me.langCd !== locale;
    const shouldSyncTimeZone = Boolean(timeZone) && me.timeZone !== timeZone;
    if (!shouldSyncLanguage && !shouldSyncTimeZone) return;
    if (syncingRef.current) return;

    syncingRef.current = true;
    updatePreferences(user, {
      ...(shouldSyncLanguage ? { langCd: locale } : {}),
      ...(shouldSyncTimeZone ? { timeZone } : {}),
    })
      .then((updated) => {
        void mutateMe(updated, { revalidate: false });
        // NSM 이번 주 진척은 서버가 사용자 시간대로 주 경계를 잡는다 — 시간대가 바뀌었으면 다시 받는다.
        if (shouldSyncTimeZone) void invalidateNsmWeeklyProgress();
      })
      .catch(() => {
        // 실패 시 다음 effect에서 재시도
      })
      .finally(() => {
        syncingRef.current = false;
      });
  }, [user, me, locale, localeSource, mutateMe]);

  return null;
}
