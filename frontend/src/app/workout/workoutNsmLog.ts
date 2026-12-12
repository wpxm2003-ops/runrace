import type { NsmSessionLogBody } from "@/lib/api/types";
import { nsmCompletedReps, type NsmWorkout } from "@/lib/nsmSessionProgress";

export function buildNsmLog(workout: NsmWorkout | null): NsmSessionLogBody | null {
  const session = workout?.session;
  if (!workout || !session?.isSubT) return null;
  const repsDone = nsmCompletedReps(workout);
  return {
    workoutId: null,
    day: session.day,
    kind: session.kind as "SHORT" | "MEDIUM" | "LONG",
    targetPaceSec: session.targetPaceSec ?? null,
    repsPlanned: session.reps ?? null,
    repsDone,
    completed: session.reps != null && repsDone === session.reps,
  };
}
