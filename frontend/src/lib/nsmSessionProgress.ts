import type { TrainingPlan } from "./api/types";
import { toWallClockIso } from "./format";
import { weeklyPlan, type NsmSession, type NsmVolumeBand } from "./nsm";
import { localJson } from "./safeStorage";

type NsmRep = {
  baseSec: number;
  baseDist: number;
  distanceAtSec?: number;
  end?: { elapsedSec: number; completed: boolean };
};

export type NsmWorkout = {
  startDay: string;
  /** Undefined while the start-day plan is loading. Null means no guided prescription. */
  session?: NsmSession | null;
  reps: NsmRep[];
};

export function nsmPrescription(plan: TrainingPlan | null, startDay: string): NsmSession | null {
  if (!plan) return null;
  const day = (new Date(`${startDay}T00:00:00Z`).getUTCDay() + 6) % 7;
  const session = weeklyPlan(
    plan.thresholdPaceSec,
    plan.subTDays,
    (plan.weeklyBand ?? undefined) as NsmVolumeBand | undefined,
  )[day];
  return session?.isSubT ? session : null;
}

export function createNsmWorkout(startedAt: number, plan?: TrainingPlan | null): NsmWorkout {
  const startDay = toWallClockIso(startedAt).slice(0, 10);
  return { startDay, session: plan === undefined ? undefined : nsmPrescription(plan, startDay), reps: [] };
}

export function nsmRepTarget(session: NsmSession) {
  return {
    seconds: session.repUnit === "min" ? (session.repAmount ?? 0) * 60 : null,
    meters: session.repUnit === "km" ? (session.repAmount ?? 0) * 1000 : null,
  };
}

export function nsmCompletedReps(workout: NsmWorkout): number {
  return workout.reps.filter((rep) => rep.end?.completed).length;
}

export function nsmPhase(workout: NsmWorkout): "ready" | "work" | "rest" | "done" {
  const rep = workout.reps.at(-1);
  if (!rep) return "ready";
  if (!rep.end) return "work";
  return workout.reps.length >= (workout.session?.reps ?? 1) ? "done" : "rest";
}

export function startNsmReps(workout: NsmWorkout, elapsedSec: number, distanceM: number): NsmWorkout {
  return { ...workout, reps: [{ baseSec: elapsedSec, baseDist: distanceM }] };
}

export function skipNsmRep(workout: NsmWorkout, elapsedSec: number): NsmWorkout {
  const rep = workout.reps.at(-1)!;
  return {
    ...workout,
    reps: [...workout.reps.slice(0, -1), { ...rep, end: { elapsedSec, completed: false } }],
  };
}

/** Advance by actual deadlines and undo transitions past an auto-pause's corrected clock. */
export function reconcileNsmWorkout(workout: NsmWorkout, elapsedSec: number, distanceM: number): NsmWorkout {
  const session = workout.session;
  if (!session || !workout.reps.length) return workout;
  const { seconds, meters } = nsmRepTarget(session);
  const last = workout.reps.at(-1)!;
  const corrected = last.baseSec > elapsedSec || (last.end?.elapsedSec ?? 0) > elapsedSec;
  let reps = corrected
    ? workout.reps
      .filter((rep) => rep.baseSec <= elapsedSec)
      .map((rep) => rep.end && rep.end.elapsedSec > elapsedSec ? { ...rep, end: undefined } : rep)
    : workout.reps;
  const rep = reps.at(-1);
  if (!rep) return { ...workout, reps };

  let end = rep.end;
  if (!end) {
    const reachedAt = seconds != null && elapsedSec >= rep.baseSec + seconds
      ? rep.baseSec + seconds
      : meters != null && distanceM - rep.baseDist >= meters
        ? elapsedSec
        : null;
    if (reachedAt != null) {
      end = { elapsedSec: reachedAt, completed: true };
      reps = [...reps.slice(0, -1), { ...rep, end }];
    }
  }
  if (end && reps.length < (session.reps ?? 1)) {
    const restEnd = end.elapsedSec + (session.restSec ?? 0);
    if (elapsedSec >= restEnd) {
      // Recover elapsed rest, but never award an entire unobserved next rep.
      const missedWork = seconds != null && elapsedSec >= restEnd + seconds;
      reps = [...reps, {
        baseSec: missedWork ? elapsedSec : restEnd,
        baseDist: distanceM,
        distanceAtSec: elapsedSec,
      }];
    }
  }
  return reps === workout.reps ? workout : { ...workout, reps };
}

/** Legacy guides did not record the owning workout and cannot be restored safely. */
export function clearNsmProgress(): void {
  localJson("nsm_rep_progress_v1").remove();
}
