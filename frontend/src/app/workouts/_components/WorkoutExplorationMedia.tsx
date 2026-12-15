"use client";

import type { User } from "firebase/auth";
import { useState } from "react";
import { WorkoutMedia } from "@/app/_components/WorkoutMedia";
import { useWorkoutExploration } from "@/lib/useWorkoutExploration";
import { EXPLORATION_COLORS } from "@/lib/explorationCells";
import { useLocale } from "@/lib/i18n";
import { workoutInsightsCopy } from "@/lib/i18n/workoutInsightsCopy";

export function WorkoutExplorationMedia({
  user, initiallyOpen, media,
}: {
  user: User;
  initiallyOpen: boolean;
  media: React.ComponentProps<typeof WorkoutMedia>;
}) {
  const { locale } = useLocale();
  const copy = workoutInsightsCopy[locale];
  const [open, setOpen] = useState(initiallyOpen);
  const { result, refresh } = useWorkoutExploration(user, open);
  const exploration = open && result.status === "ready" ? result.data : undefined;
  const filled = exploration && Object.keys(exploration.visits).length > 0;

  return (
    <section aria-label={copy.explore}>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" aria-pressed={open} aria-controls="workout-exploration-map"
          className="min-h-11 rounded-lg border border-emerald-700 px-3 text-sm font-semibold text-emerald-900 aria-pressed:bg-emerald-100"
          onClick={() => setOpen(!open)}>
          {copy.showZones}
        </button>
        {open && result.status === "loading" && <span role="status" className="text-xs text-muted">{copy.exploreLoading}</span>}
      </div>
      <div id="workout-exploration-map">
        <WorkoutMedia {...media} exploration={exploration} />
      </div>
      {open && result.status === "error" && (
        <div className="mt-2 text-sm">
          <p role="alert">{copy.exploreError}</p>
          <button type="button" className="min-h-11 font-semibold underline" onClick={refresh}>{copy.refresh}</button>
        </div>
      )}
      {filled && (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted" aria-label={copy.zoneLegend}>
          {exploration.latestNew.length > 0 && (
            <li className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-sm border-2 bg-emerald-100"
                style={{ borderColor: EXPLORATION_COLORS.latestNew }} />
              {copy.latestNewOnMap}
            </li>
          )}
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-sm border-2 border-dashed bg-slate-100"
              style={{ borderColor: EXPLORATION_COLORS.visited }} />
            {copy.previouslyVisited}
          </li>
        </ul>
      )}
      {exploration && !filled && <p className="mt-2 text-xs text-muted">{copy.fillWithGps}</p>}
    </section>
  );
}
