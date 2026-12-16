"use client";

import Link from "next/link";
import { useLocale } from "@/lib/i18n";
import type { PersonalRunning } from "@/lib/api/personalRunning";
import { recordFirstUse } from "@/lib/firstUsePreferences";

const text = {
  ko: ["오늘의 러닝 미션", "가볍게 걷거나 달려요", "오늘 달성", "남음", "내일 목표", "최근 7일", "오늘 미션 시작", "저장한 GPS와 사진을 첨부한 실내 운동이 반영돼요. 7일 도전은 GPS 300m부터 인정돼요."],
  en: ["Today’s running mission", "Walk or run at an easy pace", "Completed today", "left", "Tomorrow’s goal", "Last 7 days", "Start today’s mission", "Saved GPS workouts and photo-backed indoor workouts count here. The 7-day challenge counts GPS runs of 300 m or more."],
  ja: ["今日のランニングミッション", "軽く歩くか走りましょう", "今日の目標を達成", "残り", "明日の目標", "直近7日間", "今日のミッションを始める", "保存したGPSランと写真付きの屋内ランが対象です。7日間チャレンジはGPSで300 m以上のランが対象です。"],
  zh: ["今日跑步任务", "轻松走一走或跑一跑", "今日已达成", "还差", "明日目标", "最近 7 天", "开始今日任务", "已保存的 GPS 运动和附照片的室内运动均计入任务。7 天挑战仅计入至少 300 米的 GPS 跑步。"],
  es: ["Misión de carrera de hoy", "Camina o corre a un ritmo suave", "Completada hoy", "restantes", "Meta de mañana", "Últimos 7 días", "Empezar la misión de hoy", "Cuentan las sesiones guardadas con GPS y las de interior con foto. El reto de 7 días cuenta las carreras con GPS de al menos 300 m."],
} as const;

export function DailyMissionCard({ mission, home }: {
  mission: NonNullable<PersonalRunning["dailyMission"]>;
  home: boolean;
}) {
  const { locale } = useLocale();
  const [title, easy, done, remaining, tomorrow, lastWeek, start, rules] = text[locale];
  const meters = new Intl.NumberFormat(locale, { style: "unit", unit: "meter", unitDisplay: "short" });
  const kilometers = new Intl.NumberFormat(locale, { style: "unit", unit: "kilometer", unitDisplay: "short", maximumFractionDigits: 1 });
  const formatGoal = (goalM: number) => goalM >= 1000 ? kilometers.format(goalM / 1000) : meters.format(goalM);
  const date = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
  const { today, week, tomorrowGoalM } = mission;
  const remainingM = Math.max(0, today.goalM - today.distanceM);
  const remainingLabel = locale === "ja" || locale === "zh"
    ? `${remaining} ${meters.format(remainingM)}` : `${meters.format(remainingM)} ${remaining}`;
  const goal = formatGoal(today.goalM);
  return (
    <section aria-label={title} data-testid="daily-running-mission"
      className="mb-4 min-w-0 rounded-xl border border-line bg-zinc-50 p-3 text-left break-keep [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-black text-ink">{title}</h2>
        <p className="text-xs font-semibold text-muted">{easy}</p>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <strong className="text-sm tabular-nums text-ink" data-testid="mission-distance">{meters.format(today.distanceM)} / {goal}</strong>
        <span role="status" className="text-xs font-bold text-emerald-900">{today.complete ? done : remainingLabel}</span>
      </div>
      <progress aria-label={title} max={today.goalM} value={Math.min(today.goalM, today.distanceM)}
        className="mt-1 h-2 w-full overflow-hidden rounded-full accent-emerald-700" />
      <p className="mt-2 text-xs font-semibold text-muted" data-testid="tomorrow-mission">{tomorrow} · {formatGoal(tomorrowGoalM)}</p>
      {home && (
        <div className="mt-2">
          <p className="text-xs text-muted">{lastWeek}</p>
          <ul className="mt-1 grid grid-cols-7 gap-1">
            {week.map((day) => (
              <li key={day.date} aria-label={`${day.date} · ${meters.format(day.distanceM)} / ${meters.format(day.goalM)}`}
                data-complete={day.complete}
                className={`min-w-0 rounded-md py-1 text-center text-xs font-semibold ${day.complete ? "bg-emerald-100 text-emerald-950" : "bg-white text-muted"}`}>
                {date.format(new Date(`${day.date}T12:00:00Z`))}
                {day.complete && <span className="ml-0.5" aria-hidden="true">✓</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-2 text-xs text-muted">{rules}</p>
      {home && !today.complete && (
        <Link href="/workout" onClick={() => recordFirstUse("MISSION_START_TAP")}
          className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-night px-3 py-2 text-sm font-bold text-white">{start}</Link>
      )}
    </section>
  );
}
