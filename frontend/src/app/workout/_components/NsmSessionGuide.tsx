import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import { nsmCompletedReps, nsmPhase, nsmRepTarget, type NsmWorkout } from "@/lib/nsmSessionProgress";
import { formatDistance, formatGapDistance, formatPaceSecPerUnit, KM_PER_MI } from "@/lib/units";
import { GPS_PACE_FIX_MAX_AGE_MS } from "@/lib/workoutGpsWatchdog";
import type { WorkoutPaceWindow } from "@/lib/workoutSessionRuntime";

export function NsmSessionGuide({
  workout,
  distanceM,
  elapsedSec,
  paceWindow,
  running,
  onRepAction,
}: {
  workout: NsmWorkout;
  distanceM: number;
  elapsedSec: number;
  paceWindow: WorkoutPaceWindow | null;
  running: boolean;
  onRepAction?: (action: "start" | "skip", rep: number) => void;
}) {
  const { t, locale } = useLocale();
  const { unit } = useUnit();
  const session = workout.session;
  if (!session) return null;
  const reps = session.reps ?? 1;
  const phase = nsmPhase(workout);
  const targetPace = session.targetPaceSec ?? 0;
  const restSec = session.restSec ?? 0;
  const { seconds: targetSec, meters: targetM } = nsmRepTarget(session);
  const unitFactor = unit === "mi" ? KM_PER_MI : 1;
  const pace = (secPerKm: number) => `${formatPaceSecPerUnit(secPerKm * unitFactor)}/${unit}`;

  const darkCard = "mb-3 rounded-xl border border-zinc-900 bg-zinc-900 p-3 text-white";

  if (phase === "ready") {
    const amount = targetM != null
      ? formatDistance(targetM, unit)
      : session.repAmount != null && session.repUnit
        ? t.nsm_rep_amount(session.repAmount, session.repUnit, locale)
        : null;
    return (
      <div className={darkCard}>
        <div className="text-xs text-zinc-400">{t.nsm_guide_label}</div>
        <div className="mt-0.5 text-sm font-semibold">
          {amount && `${t.nsm_guide_reps(reps)} ${amount} · `}
          {t.nsm_guide_prescription(pace(targetPace), restSec)}
        </div>
        {onRepAction && (
          <button
            type="button"
            disabled={!running}
            onClick={() => onRepAction("start", 0)}
            className="mt-2 w-full rounded-lg bg-white py-2 text-sm font-semibold text-zinc-900 disabled:opacity-50"
          >
            {t.nsm_guide_start}
          </button>
        )}
        <p className="mt-2 text-[11px] text-zinc-400">
          {t.nsm_hot_day_note(Math.round(5 * unitFactor), Math.round(15 * unitFactor), unit)}
        </p>
      </div>
    );
  }

  if (phase === "done") {
    const completed = nsmCompletedReps(workout);
    return (
      <div className="mb-3 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-emerald-900">
        <div className="text-sm font-semibold">
          {completed === reps ? t.nsm_done(reps) : t.nsm_guide_partial(completed, reps)}
        </div>
        <div className="mt-0.5 text-xs text-emerald-700">{t.nsm_guide_done_sub}</div>
      </div>
    );
  }

  const rep = workout.reps.at(-1)!;
  if (phase === "rest") {
    const remaining = Math.max(0, Math.ceil(rep.end!.elapsedSec + restSec - elapsedSec));
    return (
      <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">{t.nsm_rest}</span>
          <span className="text-2xl font-bold tabular-nums">{t.nsm_remain_sec(remaining)}</span>
        </div>
        <div className="mt-0.5 text-xs text-amber-700">{t.nsm_rest_next(workout.reps.length + 1, reps)}</div>
      </div>
    );
  }

  const coveredM = distanceM - rep.baseDist;
  const workedSec = elapsedSec - rep.baseSec;
  const hasFreshFix = paceWindow != null && Date.now() - paceWindow.fixAt <= GPS_PACE_FIX_MAX_AGE_MS;
  let repPace: number | null = null;
  if (running && paceWindow && hasFreshFix) {
    const measuredM = distanceM - Math.max(rep.baseDist, paceWindow.baseDist);
    const measuredSec = paceWindow.fixElapsedSec - Math.max(rep.distanceAtSec ?? rep.baseSec, paceWindow.baseSec);
    if (measuredM > 50 && measuredSec > 0) repPace = Math.round(measuredSec / (measuredM / 1000));
  }

  let progressLabel: string;
  if (targetM != null) {
    const remainM = Math.max(0, targetM - coveredM);
    const remaining = remainM >= (unit === "mi" ? KM_PER_MI * 1000 : 1000)
      ? formatDistance(remainM, unit)
      : formatGapDistance(remainM, unit);
    progressLabel = t.nsm_guide_distance_remaining(remaining);
  } else {
    progressLabel = t.nsm_remain_sec(Math.max(0, Math.ceil((targetSec ?? 0) - workedSec)));
  }

  const isFinalReps = workout.reps.length >= reps - 1;
  let cue: { text: string; cls: string };
  if (!running) {
    cue = { text: t.nsm_guide_paused, cls: "text-zinc-500" };
  } else if (!hasFreshFix) {
    cue = { text: t.nsm_guide_pace_unavailable, cls: "text-zinc-500" };
  } else if (repPace == null) {
    cue = { text: t.nsm_cue_measuring, cls: "text-zinc-500" };
  } else if (repPace < targetPace - 6) {
    cue = { text: t.nsm_cue_too_fast, cls: "text-red-600" };
  } else if (repPace > targetPace + 6) {
    cue = isFinalReps
      ? { text: t.nsm_cue_hold, cls: "text-amber-700" }
      : { text: t.nsm_cue_slow, cls: "text-amber-700" };
  } else {
    cue = { text: t.nsm_cue_ok, cls: "text-emerald-700" };
  }

  return (
    <div className={darkCard}>
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">
          {t.nsm_rep} {workout.reps.length}/{reps}
        </span>
        <span className="text-xs text-zinc-400">{progressLabel}</span>
      </div>
      <div className="mt-1.5 flex items-end justify-between">
        <div>
          <div className="text-[11px] text-zinc-400">{t.nsm_target}</div>
          <div className="text-lg font-bold tabular-nums">{pace(targetPace)}</div>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-zinc-400">{t.nsm_current_rep}</div>
          <div className="text-lg font-bold tabular-nums">{repPace != null ? pace(repPace) : "-"}</div>
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className={`rounded bg-white px-1.5 py-0.5 text-xs font-medium ${cue.cls}`}>{cue.text}</span>
        {onRepAction && (
          <button
            type="button"
            disabled={!running}
            onClick={() => onRepAction("skip", workout.reps.length)}
            className="shrink-0 rounded-md bg-white/10 px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-white/20 disabled:opacity-50"
          >
            {t.nsm_next_rep}
          </button>
        )}
      </div>
    </div>
  );
}
