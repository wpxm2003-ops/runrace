"use client";

import { useCallback, useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { createClientWorkoutId } from "./workoutRequestId";
import { loadWorkoutForOwner, saveWorkout } from "./workoutPersistence";
import { computeWorkoutElapsedSec } from "./workoutSessionMath";
import type { WorkoutRuntimeRef } from "./workoutSessionRuntime";
import { buildPersistedWorkout, inferIdlePauseAt } from "./workoutSessionTransitions";
import {
  creditedPathDistanceMeters,
  type LatLng,
  type WorkoutStatus,
} from "./workoutTrack";

type Ref<T> = MutableRefObject<T>;
type Setter<T> = Dispatch<SetStateAction<T>>;

type RestoreOptions = {
  currentUid: string | null;
  authLoading: boolean;
  runtimeRef: WorkoutRuntimeRef;
  restoreAttemptedUidRef: Ref<string | null>;
  clampIdlePauseAt: (timeMs: number) => number;
  clearWatch: () => void;
  resetRuntime: () => void;
  startWatch: () => void;
  setPath: Setter<LatLng[]>;
  setPosition: Setter<LatLng | null>;
  setDistanceM: Setter<number>;
  setAutoPaused: Setter<boolean>;
  setElapsedSec: Setter<number>;
  setStatus: Setter<WorkoutStatus>;
};

/** Keeps persisted workout ownership aligned with Firebase authentication changes. */
export function useWorkoutSessionRestore(options: RestoreOptions) {
  const {
    currentUid, authLoading, runtimeRef, restoreAttemptedUidRef, clampIdlePauseAt,
    clearWatch, resetRuntime, startWatch, setPath, setPosition, setDistanceM,
    setAutoPaused, setElapsedSec, setStatus,
  } = options;

  const suspendForAuthChange = useCallback((ownerUid: string) => {
    const rt = runtimeRef.current;
    if (rt.status !== "idle" && rt.runStarted != null) {
      const now = Date.now();
      if (rt.status === "running") {
        const inferred = inferIdlePauseAt(rt.idleAnchor, now, clampIdlePauseAt);
        rt.pauseStarted = inferred ?? now;
        rt.autoPaused = inferred != null;
        rt.status = "paused";
      }
      saveWorkout(buildPersistedWorkout(ownerUid, "paused", rt.runStarted, rt));
    }
    clearWatch();
    restoreAttemptedUidRef.current = null;
    resetRuntime();
  }, [clampIdlePauseAt, clearWatch, resetRuntime, restoreAttemptedUidRef, runtimeRef]);

  useEffect(() => {
    if (authLoading) return;
    const ownerUid = runtimeRef.current.sessionOwnerUid;
    if (ownerUid != null && ownerUid !== currentUid) {
      suspendForAuthChange(ownerUid);
    } else if (currentUid == null) {
      restoreAttemptedUidRef.current = null;
    }
  }, [authLoading, currentUid, restoreAttemptedUidRef, runtimeRef, suspendForAuthChange]);

  useEffect(() => {
    if (authLoading || currentUid == null) return;
    const ownerUid = currentUid;
    const rt = runtimeRef.current;
    if (rt.status !== "idle" || restoreAttemptedUidRef.current === ownerUid) return;
    restoreAttemptedUidRef.current = ownerUid;

    const saved = loadWorkoutForOwner(ownerUid);
    if (!saved) return;
    rt.sessionOwnerUid = ownerUid;
    rt.clientWorkoutId = saved.clientWorkoutId ?? createClientWorkoutId();
    rt.runStarted = saved.runStartedAt;
    rt.pausedAccum = saved.pausedAccumMs;
    rt.path = saved.path;
    setPath(saved.path);
    rt.lastPathPoint = saved.path[saved.path.length - 1] ?? null;
    setPosition(rt.lastPathPoint);
    rt.reanchorNext = true;
    const restoredDistance = saved.distanceM ?? creditedPathDistanceMeters(saved.path);
    rt.distanceAccum = restoredDistance;
    setDistanceM(restoredDistance);

    const restoredAnchor = saved.idleAnchor ?? {
      timeMs: saved.lastMovementAt ?? saved.savedAt,
      distanceM: restoredDistance,
    };
    rt.idleAnchor = restoredAnchor.position || !rt.lastPathPoint
      ? restoredAnchor
      : {
          ...restoredAnchor,
          position: {
            lat: rt.lastPathPoint.lat,
            lng: rt.lastPathPoint.lng,
          },
        };
    const lastT = rt.lastPathPoint?.t;
    rt.lastAppendWallMs = lastT != null
      ? saved.runStartedAt + saved.pausedAccumMs + lastT
      : null;

    if (saved.status === "running") {
      const idlePausedAt = inferIdlePauseAt(rt.idleAnchor, Date.now(), clampIdlePauseAt);
      if (idlePausedAt != null) {
        rt.pauseStarted = idlePausedAt;
        rt.autoPaused = true;
        setAutoPaused(true);
        setElapsedSec(computeWorkoutElapsedSec(
          saved.runStartedAt, saved.pausedAccumMs, idlePausedAt,
        ));
        setStatus("paused");
        rt.status = "paused";
      } else {
        rt.pauseStarted = null;
        rt.autoPaused = false;
        setAutoPaused(false);
        setElapsedSec(computeWorkoutElapsedSec(saved.runStartedAt, saved.pausedAccumMs, null));
        setStatus("running");
        rt.status = "running";
        startWatch();
      }
    } else {
      rt.autoPaused = saved.autoPaused === true;
      setAutoPaused(saved.autoPaused === true);
      rt.pauseStarted = saved.pauseStartedAt;
      setElapsedSec(computeWorkoutElapsedSec(
        saved.runStartedAt, saved.pausedAccumMs, saved.pauseStartedAt,
      ));
      setStatus("paused");
      rt.status = "paused";
    }
  }, [
    authLoading, clampIdlePauseAt, currentUid, restoreAttemptedUidRef, runtimeRef,
    setAutoPaused, setDistanceM, setElapsedSec, setPath, setPosition, setStatus, startWatch,
  ]);
}
