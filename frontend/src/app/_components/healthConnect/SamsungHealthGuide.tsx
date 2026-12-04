"use client";

import { useState } from "react";
import { useLocale } from "@/lib/i18n";

/**
 * 삼성 헬스 → Health Connect 연동을 켜는 단계 안내(접이식).
 * 한국 갤럭시 사용자는 대부분 이 경로라 가장 흔한 "기록이 안 보여요"의 답이다.
 */
export function SamsungHealthGuide({
  className = "",
  defaultOpen = false,
}: {
  className?: string;
  defaultOpen?: boolean;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`rounded-xl border border-zinc-200 bg-zinc-50 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-medium text-zinc-800"
      >
        <span>{t.hc_samsung_guide_title}</span>
        <span className="text-zinc-400" aria-hidden="true">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open ? (
        <div className="border-t border-zinc-200 px-3 py-3">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-zinc-700">
            {t.hc_samsung_steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="mt-2 text-xs leading-relaxed text-zinc-500">{t.hc_samsung_note}</p>
        </div>
      ) : null}
    </div>
  );
}
