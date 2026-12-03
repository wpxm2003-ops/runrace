"use client";

import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import { NO_PACER, PACER_PACE_OPTIONS, formatPacerPace } from "@/lib/pacer";

/**
 * 레이스 생성·수정 폼의 페이서 봇 선택 — 없음 또는 페이스 하나(레이스당 최대 1명).
 * 값은 초/km, 0이면 페이서 없음.
 */
export function PacerPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: number;
  onChange: (paceSec: number) => void;
  disabled?: boolean;
}) {
  const { t } = useLocale();
  const { unit } = useUnit();
  const options: { pace: number; label: string }[] = [
    { pace: NO_PACER, label: t.pacer_form_none },
    ...PACER_PACE_OPTIONS.map((pace) => ({ pace, label: formatPacerPace(pace, unit) })),
  ];

  return (
    <div className="mt-3 border-t border-zinc-100 pt-3">
      <div className="flex items-center gap-1.5 text-sm font-medium text-zinc-900">
        <span aria-hidden>🤖</span>
        <span id="pacer-picker-label">{t.pacer_form_label}</span>
      </div>
      <div
        role="radiogroup"
        aria-labelledby="pacer-picker-label"
        className="mt-2 grid grid-cols-4 gap-1.5"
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
              className={`h-9 min-w-0 rounded-xl border px-1 text-xs font-semibold tabular-nums transition-colors disabled:opacity-50 ${
                selected
                  ? "border-zinc-950 bg-zinc-950 text-white"
                  : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-zinc-500">{t.pacer_form_desc}</p>
    </div>
  );
}
