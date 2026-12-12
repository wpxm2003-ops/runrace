"use client";

import type { NsmSharedReport } from "@/lib/api/types";
import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import { KM_PER_MI } from "@/lib/units";

export default function ShareSummary({ report }: { report: NsmSharedReport }) {
  const { t, locale } = useLocale();
  const { unit } = useUnit();
  const convertedPace = unit === "mi" ? report.paceChangeSec * KM_PER_MI : report.paceChangeSec;
  const pace = new Intl.NumberFormat(locale, { signDisplay: "exceptZero", maximumFractionDigits: 0 });
  const vdot = new Intl.NumberFormat(locale, { signDisplay: "exceptZero", maximumFractionDigits: 1 });
  return (
    <dl className="grid grid-cols-2 gap-4 rounded-2xl bg-zinc-100 p-4">
      <div>
        <dt className="text-sm text-zinc-600">{t.nsm_block_threshold_label}</dt>
        <dd className="text-xl font-bold">{pace.format(convertedPace)} {unit === "mi" ? t.nsm_unit_sec_per_mi : t.nsm_unit_sec_per_km}</dd>
      </div>
      <div>
        <dt className="text-sm text-zinc-600">{t.nsm_block_vdot_label}</dt>
        <dd className="text-xl font-bold">{vdot.format(report.vdotChangeTenths / 10)}</dd>
      </div>
    </dl>
  );
}
