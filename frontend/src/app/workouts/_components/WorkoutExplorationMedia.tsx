"use client";

import type { User } from "firebase/auth";
import { useMemo, useState } from "react";
import { WorkoutMedia } from "@/app/_components/WorkoutMedia";
import { useWorkoutExploration } from "@/lib/useWorkoutExploration";
import { decodeStreetLine, explorationFocusPath, STREET_COLORS, streetDistance } from "@/lib/explorationStreets";
import { useLocale } from "@/lib/i18n";
import { explorationCopy } from "@/lib/i18n/explorationCopy";
import { useUnit } from "@/lib/UnitContext";
import { localDateKey } from "@/lib/workoutStats";
import type { LatLng } from "@/lib/workoutTrack";

function bubblePoint(lines: LatLng[][]): LatLng | undefined {
  let longest = 0;
  let point: LatLng | undefined;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const length = Math.hypot(b.lat - a.lat, (b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180));
      if (length <= longest) continue;
      longest = length;
      point = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
    }
  }
  return point;
}

export function WorkoutExplorationMedia({
  user, workoutId, initiallyOpen, media,
}: {
  user: User;
  workoutId: number;
  initiallyOpen: boolean;
  media: React.ComponentProps<typeof WorkoutMedia>;
}) {
  const { locale } = useLocale();
  const { unit } = useUnit();
  const copy = explorationCopy[locale];
  const [open, setOpen] = useState(initiallyOpen);
  const [cumulative, setCumulative] = useState(false);
  const { result, refresh } = useWorkoutExploration(user, open, workoutId);
  const data = result.status === "ready" ? result.data : null;
  const workout = data?.workout;
  const newMeters = workout?.newMeters ?? 0;
  const excluded = data?.routeStatus === "EXCLUDED";
  const partial = data?.routeStatus === "PARTIAL";
  const lines = useMemo(() => data && {
    network: data.network.map(decodeStreetLine),
    previous: data.previous.map(decodeStreetLine),
    discovered: data.discovered.map(decodeStreetLine),
  }, [data]);
  const usablePath = useMemo(() => lines
    ? [...lines.previous, ...lines.discovered].flat()
    : [], [lines]);
  const focusPath = useMemo(() => explorationFocusPath(media.path, usablePath), [media.path, usablePath]);
  const exploration = useMemo(() => {
    if (!open || !lines || !data || (!workout && !(cumulative && lines.network.length))) return undefined;
    const point = cumulative ? undefined : bubblePoint(lines.discovered);
    return {
      network: cumulative ? lines.network : lines.network.slice(0, data.priorLineCount),
      previous: cumulative ? [] : lines.previous,
      discovered: lines.discovered,
      bubble: point && { point, label: copy.fresh },
      cumulative,
      focusPath: workout ? focusPath : lines.network.flat(),
    };
  }, [open, cumulative, workout, lines, data, copy.fresh, focusPath]);
  const date = workout && new Date(workout.startedAtLocal + "Z");
  const isToday = workout?.startedAtLocal.slice(0, 10) === localDateKey(new Date().toISOString());

  return (
    <section aria-label={copy.title} className="min-w-0 rounded-[18px] border border-[#e6e8ef] bg-white p-3.5 text-[#1a203b] sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-[17px] leading-tight font-extrabold tracking-tight">{copy.title}</h2>
        {open && date && (
          <small className="text-xs text-[#646b7e]">
            <time dateTime={workout.startedAtLocal}>{new Intl.DateTimeFormat(locale, {
              month: "short", day: "numeric", timeZone: "UTC", ...(isToday ? {} : { year: "numeric" }),
            }).format(date)}</time>
            {" · "}{streetDistance(workout.distanceMeters, unit, locale)}
          </small>
        )}
      </div>
      {open ? (
        <div role="group" aria-label={copy.title} className="mt-3 mb-3 grid grid-cols-2 gap-1 rounded-[13px] bg-[#f0f2f6] p-1">
          {[isToday ? copy.today : copy.workout, copy.all].map((label, index) => (
            <button key={index} type="button" aria-pressed={cumulative === Boolean(index)}
              className="min-h-11 min-w-0 rounded-[10px] px-1.5 py-1 text-xs leading-tight font-semibold break-words text-[#555c70] aria-pressed:bg-white aria-pressed:font-extrabold aria-pressed:text-[#171f36] aria-pressed:shadow-sm sm:text-sm"
              onClick={() => setCumulative(Boolean(index))}>{label}</button>
          ))}
        </div>
      ) : (
        <button type="button" className="min-h-11 text-sm font-semibold text-[#414e7d] underline underline-offset-4"
          onClick={() => setOpen(true)}>{copy.open}</button>
      )}
      <div data-testid="street-map">
        <WorkoutMedia {...media} exploration={exploration}
          {...(exploration && media.importedLabel ? { importedLabel: null, path: usablePath } : {})} />
      </div>
      {open && result.status === "loading" && <p role="status" className="mt-3 text-sm">{copy.loading}</p>}
      {open && result.status === "error" && (
        <div className="mt-3 text-sm">
          <p role="alert">{copy.error}</p>
          <button type="button" className="min-h-11 underline" onClick={refresh}>{copy.retry}</button>
        </div>
      )}
      {open && data && (excluded || partial || (!workout && !exploration)) && (
        <p className="mt-3 text-sm" role="status" data-testid={excluded ? "exploration-excluded" : undefined}>
          {excluded ? copy.excluded : partial ? copy.partial : copy.empty}
        </p>
      )}
      {exploration && data && (
        <>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-semibold text-[#53596b]">
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-1 w-4 shrink-0 rounded-full" style={{ background: STREET_COLORS.previous }} />
              {copy.previous}
            </li>
            {lines && lines.discovered.length > 0 && (
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-1 w-4 shrink-0 rounded-full" style={{ background: STREET_COLORS.discovered }} />
                {copy.fresh}
              </li>
            )}
          </ul>
          <div className="mt-3" role="status">
            <p className="text-sm font-medium text-[#414961]">
              {cumulative ? copy.once : newMeters > 0 ? copy.fresh : copy.none}
            </p>
            <strong data-testid="street-distance"
              className={`text-[26px] leading-tight font-extrabold tracking-tight ${!cumulative && newMeters > 0 ? "text-[#c6440a]" : "text-[#414e7d]"}`}>
              {streetDistance(cumulative ? data.totalMeters : newMeters, unit, locale)}
            </strong>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#646b7e]">{copy.approximate}</p>
        </>
      )}
      {open && (
        <button type="button" className="mt-1 min-h-11 text-xs font-semibold text-[#414e7d] underline underline-offset-4"
          onClick={() => { setOpen(false); setCumulative(false); }}>{copy.route}</button>
      )}
    </section>
  );
}
