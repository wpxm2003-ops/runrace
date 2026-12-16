"use client";

import type { ReactNode } from "react";
import type { PersonalRunning } from "@/lib/api/personalRunning";
import { useLocale } from "@/lib/i18n";

export const dailyMissionText = {
  ko: { title: "오늘의 러닝 미션", gps: "GPS로 미션 시작", done: "오늘 달성", remaining: "남음", tomorrow: "내일 목표", lastWeek: "최근 7일", rules: "GPS와 사진을 첨부한 실내 운동의 저장 거리를 더해요." },
  en: { title: "Today’s running mission", gps: "Start mission with GPS", done: "Completed today", remaining: "left", tomorrow: "Tomorrow’s goal", lastWeek: "Last 7 days", rules: "Distance from saved GPS and indoor workouts with a photo counts." },
  ja: { title: "今日のランニングミッション", gps: "GPSでミッション開始", done: "今日の目標を達成", remaining: "残り", tomorrow: "明日の目標", lastWeek: "直近7日間", rules: "保存したGPS記録と写真付き室内記録の距離が対象です。" },
  zh: { title: "今日跑步任务", gps: "用 GPS 开始任务", done: "今日已完成", remaining: "还剩", tomorrow: "明日目标", lastWeek: "最近 7 天", rules: "累计已保存的 GPS 运动和附照片的室内运动距离。" },
  es: { title: "Misión de carrera de hoy", gps: "Iniciar misión con GPS", done: "Completada hoy", remaining: "restantes", tomorrow: "Meta de mañana", lastWeek: "Últimos 7 días", rules: "Suma la distancia guardada con GPS o en interior con foto." },
} as const;

export function DailyMissionCard({ mission, home = false, children }: {
  mission: PersonalRunning["dailyMission"];
  home?: boolean;
  children?: ReactNode;
}) {
  const { locale } = useLocale();
  const { title, done, remaining, tomorrow, lastWeek, rules } = dailyMissionText[locale];
  const meters = new Intl.NumberFormat(locale, { style: "unit", unit: "meter", unitDisplay: "short" });
  const kilometers = new Intl.NumberFormat(locale, { style: "unit", unit: "kilometer", unitDisplay: "short", maximumFractionDigits: 1 });
  const formatGoal = (goalM: number) => goalM >= 1000 ? kilometers.format(goalM / 1000) : meters.format(goalM);
  const date = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
  const today = mission?.today;
  const remainingM = today ? Math.max(0, today.goalM - today.distanceM) : 0;
  const remainingLabel = locale === "ja" || locale === "zh"
    ? `${remaining} ${meters.format(remainingM)}` : `${meters.format(remainingM)} ${remaining}`;
  return (
    <section aria-label={title} data-testid="daily-running-mission" className={`mb-4 min-w-0 border border-line text-left break-keep [overflow-wrap:anywhere] ${
      home ? "rounded-card bg-panel p-3.5 shadow-card sm:p-5" : "rounded-xl bg-zinc-50 p-3"
    }`}>
      {home ? <h1 className="text-xl font-black leading-tight tracking-tight text-ink sm:text-2xl">{title}</h1>
        : <h2 className="font-black text-ink">{title}</h2>}
      {today && (
        <>
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3">
            <strong className={`${home ? "text-xl" : "text-sm"} tabular-nums text-ink`} data-testid="mission-distance">{meters.format(today.distanceM)} / {formatGoal(today.goalM)}</strong>
            <span role="status" className="text-xs font-bold text-emerald-900">{today.complete ? done : remainingLabel}</span>
          </div>
          <progress aria-label={title} max={today.goalM} value={Math.min(today.goalM, today.distanceM)}
            className="mt-1 h-2 w-full overflow-hidden rounded-full accent-emerald-700 [&::-webkit-progress-bar]:bg-zinc-200" />
        </>
      )}
      {children}
      <p className="mt-2 text-xs text-muted">{rules}</p>
      {mission && <p className="mt-2 text-xs font-semibold text-muted" data-testid="tomorrow-mission">{tomorrow} · {formatGoal(mission.tomorrowGoalM)}</p>}
      {home && mission && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-xs text-muted">{lastWeek}</p>
          <ul className="grid min-w-40 flex-1 grid-cols-7 gap-1">
            {mission.week.map((day) => (
              <li key={day.date} aria-label={`${day.date} · ${meters.format(day.distanceM)} / ${meters.format(day.goalM)}`}
                data-complete={day.complete}
                className={`min-w-0 rounded-md py-1 text-center text-xs font-semibold ${day.complete ? "bg-emerald-100 text-emerald-950" : "bg-zinc-50 text-muted"}`}>
                {date.format(new Date(`${day.date}T12:00:00Z`))}
                {day.complete && <span className="ml-0.5" aria-hidden="true">✓</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
