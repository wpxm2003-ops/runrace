"use client";

import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import {
  NO_PACER,
  PACER_PACE_OPTIONS,
  formatPacerKm,
  formatPacerPace,
  pacerDailyKm,
  pacerForecast,
  pacerLevel,
} from "@/lib/pacer";
import { formatGoalDistance } from "@/lib/units";

/** 미리보기에 쓰는 이 레이스의 기간·목표. startAt·endAt은 폼의 로컬 datetime 값, goalKm은 km. */
export type PacerRaceWindow = { startAt: string; endAt: string; goalKm: number };

/**
 * 레이스 생성·수정 폼의 페이서(가상 상대) 선택 — 없음 또는 페이스 하나(레이스당 최대 1명).
 * 값은 초/km, 0이면 페이서 없음. 선택지마다 강도·하루 거리를 붙이고, 기간·목표가 정해지면
 * 이 레이스에서 페이서가 어디까지 가는지 한 줄로 미리 보여 준다(백엔드 Pacer 규칙과 같은 계산).
 */
export function PacerPicker({
  value,
  onChange,
  disabled = false,
  race,
}: {
  value: number;
  onChange: (paceSec: number) => void;
  disabled?: boolean;
  race?: PacerRaceWindow;
}) {
  const { t } = useLocale();
  const { unit } = useUnit();
  const levelLabel = (pace: number): string => {
    const level = pacerLevel(pace);
    if (level === "easy") return t.pacer_level_easy;
    if (level === "normal") return t.pacer_level_normal;
    if (level === "fast") return t.pacer_level_fast;
    return "";
  };
  const options: { pace: number; title: string; sub: string | null }[] = [
    { pace: NO_PACER, title: t.pacer_form_none, sub: null },
    ...PACER_PACE_OPTIONS.map((pace) => ({
      pace,
      title: `${levelLabel(pace)} ${formatPacerPace(pace, unit)}`.trim(),
      sub: t.pacer_option_daily(formatPacerKm(pacerDailyKm(pace), unit)),
    })),
  ];

  const forecast =
    race && value !== NO_PACER
      ? pacerForecast(race.startAt, race.endAt, race.goalKm, value)
      : null;
  let forecastText: string | null = null;
  if (forecast && race) {
    const goal = formatGoalDistance(race.goalKm, unit).replace(" ", "");
    forecastText =
      forecast.kind === "finish"
        ? t.pacer_forecast_finish(forecast.day, goal)
        : t.pacer_forecast_short(formatPacerKm(forecast.finalKm, unit), goal);
  }

  return (
    <div className="mt-3 border-t border-zinc-100 pt-3">
      <div className="flex items-center gap-1.5 text-sm font-medium text-zinc-900">
        <span aria-hidden>🤖</span>
        <span id="pacer-picker-label">{t.pacer_form_label}</span>
      </div>
      <p className="mt-1 text-[11px] leading-snug text-zinc-500">{t.pacer_form_desc}</p>
      <div
        role="radiogroup"
        aria-labelledby="pacer-picker-label"
        className="mt-2 grid grid-cols-2 gap-1.5"
      >
        {options.map((o) => {
          const selected = value === o.pace;
          return (
            <button
              key={o.pace}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(o.pace)}
              className={`flex min-h-11 min-w-0 flex-col items-center justify-center rounded-xl border px-1.5 py-1 text-xs font-semibold tabular-nums transition-colors disabled:opacity-50 ${
                selected
                  ? "border-zinc-950 bg-zinc-950 text-white"
                  : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
              }`}
            >
              <span className="truncate">{o.title}</span>
              {o.sub ? (
                <span
                  className={`mt-0.5 truncate text-[11px] font-normal ${
                    selected ? "text-zinc-300" : "text-zinc-500"
                  }`}
                >
                  {o.sub}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {forecastText ? (
        <p
          className="mt-2 rounded-lg bg-zinc-50 px-2.5 py-2 text-[12px] leading-snug text-zinc-700"
          data-testid="pacer-forecast"
        >
          {forecastText}
        </p>
      ) : null}
    </div>
  );
}
