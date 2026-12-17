"use client";

import { useEffect } from "react";
import type { User } from "firebase/auth";
import { usePersonalRunning, type RunBadge } from "@/lib/api/personalRunning";
import { useLocale } from "@/lib/i18n";
import { DailyMissionCard } from "./DailyMissionCard";
import { runBadgeKeys, runningText } from "@/lib/i18n/personalRunning";
import { useUnit } from "@/lib/UnitContext";
import { formatGoalDistance } from "@/lib/units";

export function displayRunDate(locale: string, key: string) {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${key}T12:00:00Z`));
}

export function RunBadgeLabel({ badge }: { badge: RunBadge }) {
  const { locale } = useLocale();
  const { unit } = useUnit();
  const label = runningText[locale][runBadgeKeys[badge]];
  return badge === "TEN_KILOMETERS" ? <>{label} · {formatGoalDistance(10, unit)}</> : <>{label}</>;
}

/**
 * 운동 저장 직후 화면의 러닝 진행 요약: 오늘의 러닝 미션과 이번 저장으로 새로 얻은 배지.
 * 2회 러닝 도전 카드와 다음 러닝 예약은 2026-12에 화면에서 뺐다(백엔드는 그대로).
 */
export function PersonalRunCard({ user, earned = [] }: { user: User; earned?: RunBadge[] }) {
  const { locale } = useLocale();
  const s = runningText[locale];
  const { data, error, mutate } = usePersonalRunning(user);
  useEffect(() => {
    void mutate();
  }, [mutate]);
  const nextDayAt = data?.dailyMission?.nextDayAt;
  useEffect(() => {
    if (!nextDayAt) return;
    const remaining = Date.parse(nextDayAt) - Date.now();
    if (remaining <= 0 || !Number.isFinite(remaining)) return;
    const timer = setTimeout(() => { void mutate(); }, remaining + 1000);
    return () => clearTimeout(timer);
  }, [mutate, nextDayAt]);

  if (!data) return error ? <p role="status" className="text-sm text-muted">{s.unavailable}</p> : null;
  if (!data.dailyMission && !earned.length) return null;

  return (
    <div data-testid="personal-run-card" className="min-w-0 text-left">
      {data.dailyMission && <DailyMissionCard mission={data.dailyMission} />}
      {earned.length ? (
        <div className="grid gap-1 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800"
          role="status" data-testid="earned-run-badges">
          {earned.map((badge) => <span key={badge}>{s.newBadge} · <RunBadgeLabel badge={badge} /></span>)}
        </div>
      ) : null}
    </div>
  );
}
