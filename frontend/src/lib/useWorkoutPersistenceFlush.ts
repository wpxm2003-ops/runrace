"use client";

import { useEffect } from "react";
import { saveWorkout } from "./workoutPersistence";
import type { WorkoutRuntimeRef } from "./workoutSessionRuntime";
import { buildPersistedWorkout } from "./workoutSessionTransitions";
import type { WorkoutStatus } from "./workoutTrack";

const SAVE_INTERVAL_MS = 10_000;

function saveSnapshot(status: WorkoutStatus, runtimeRef: WorkoutRuntimeRef) {
  const rt = runtimeRef.current;
  const ownerUid = rt.sessionOwnerUid;
  if (status === "idle" || rt.runStarted == null || ownerUid == null) return;

  saveWorkout(buildPersistedWorkout(ownerUid, status, rt.runStarted, rt));
}

/** Persists lifecycle changes immediately and path snapshots at safe browser boundaries. */
export function useWorkoutPersistenceFlush(
  status: WorkoutStatus,
  autoPaused: boolean,
  runtimeRef: WorkoutRuntimeRef,
) {
  // Path changes intentionally do not trigger an immediate write: serializing the full path for
  // every GPS point grows quadratically. The interval and browser-boundary flushes cover it.
  // `runtimeRef` is the session's stable useRef object, so only lifecycle changes force a write.
  useEffect(() => {
    saveSnapshot(status, runtimeRef);
  }, [status, autoPaused, runtimeRef]);

  // `runtimeRef` is stable for the component lifetime; listeners register once.
  useEffect(() => {
    const flush = () => saveSnapshot(runtimeRef.current.status, runtimeRef);
    const onVisibility = () => { if (document.hidden) flush(); };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    const timer = setInterval(() => {
      if (runtimeRef.current.status === "running") flush();
    }, SAVE_INTERVAL_MS);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      clearInterval(timer);
    };
  }, [runtimeRef]);
}
