"use client";

import type { User } from "firebase/auth";
import { displayRunDate, RunBadgeLabel } from "@/app/_components/PersonalRunCard";
import { usePersonalRunning } from "@/lib/api/personalRunning";
import { useLocale } from "@/lib/i18n";
import { runningText } from "@/lib/i18n/personalRunning";
import { useUnit } from "@/lib/UnitContext";
import { formatDistance, formatPace } from "@/lib/units";

export function RunningGrowthCard({ user }: { user: User }) {
  const { data } = usePersonalRunning(user, "RECORDS");
  const { locale } = useLocale();
  const { unit } = useUnit();
  const s = runningText[locale];
  if (!data) return null;
  const { growth, badges } = data;
  const periods = growth.compare ? [growth.current, growth.previous] : [growth.current];

  return (
    <section data-testid="running-growth" className="my-4 min-w-0 rounded-card border border-line bg-panel p-4 shadow-card">
      <h2 className="font-black text-ink">{s.growth}</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {periods.map((period, i) => (
          <div key={period.from} className="min-w-0 rounded-xl bg-zinc-50 p-3 text-sm">
            <h3 className="font-semibold">{i === 0 ? s.recent : s.prior}</h3>
            <p className="mt-1 text-xs text-muted">
              {displayRunDate(locale, period.from)} – {displayRunDate(locale, period.to)}
            </p>
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-2 gap-y-1">
              <dt>{s.days}</dt><dd>{period.days}</dd>
              <dt>{s.distance}</dt><dd>{formatDistance(period.distanceM, unit)}</dd>
              {period.paceSecPerKm == null ? null : (
                <><dt>{s.pace}</dt><dd>{formatPace(1000, period.paceSecPerKm, unit)}/{unit}</dd></>
              )}
            </dl>
          </div>
        ))}
      </div>
      {!growth.compare ? <p className="mt-2 text-xs text-muted">{s.sample}</p> : null}
      <h3 className="mt-3 text-sm font-bold">{s.target}</h3>
      <dl className="mt-1 grid grid-cols-[1fr_auto] gap-1 text-sm">
        <dt>{s.targetDays}</dt><dd>{growth.nextDays}</dd>
        {growth.nextDistanceM > 0 ? (
          <><dt>{s.targetDistance}</dt><dd>{formatDistance(growth.nextDistanceM, unit)}</dd></>
        ) : null}
      </dl>
      {badges.length ? (
        <>
          <h3 className="mt-4 text-sm font-bold">{s.badges}</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {badges.map((badge) => (
              <li key={badge} className="rounded-lg bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">
                <RunBadgeLabel badge={badge} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
