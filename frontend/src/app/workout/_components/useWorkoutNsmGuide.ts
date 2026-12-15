import { useEffect } from "react";
import type { User } from "firebase/auth";
import { useTrainingPlan } from "@/lib/api";
import { toWallClockIso } from "@/lib/format";
import { nsmPrescription } from "@/lib/nsmSessionProgress";
import type { WorkoutSessionValue } from "@/lib/WorkoutSessionProvider";

export function useWorkoutNsmGuide(user: User | null, workout: WorkoutSessionValue) {
  const { data, status: planStatus, retry: retryPlan } = useTrainingPlan(user);
  const trainingPlan = planStatus === "ready" ? data : undefined;
  const { bindNsmPlan, clientWorkoutId, nsmWorkout } = workout;
  const ownerUid = user?.uid;

  useEffect(() => {
    if (ownerUid && clientWorkoutId && nsmWorkout && nsmWorkout.session === undefined
      && trainingPlan !== undefined) {
      bindNsmPlan(ownerUid, clientWorkoutId, trainingPlan);
    }
  }, [bindNsmPlan, clientWorkoutId, nsmWorkout, ownerUid, trainingPlan]);

  return {
    trainingPlan,
    planStatus,
    retryPlan,
    isNsmDay: nsmPrescription(trainingPlan ?? null, toWallClockIso(Date.now()).slice(0, 10)) != null,
  };
}
