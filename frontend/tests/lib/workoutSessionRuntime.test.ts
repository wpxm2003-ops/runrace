import { describe, expect, it } from "vitest";
import {
  clearWorkoutWatch,
  createWorkoutRuntime,
  resetWorkoutRuntime,
  type WorkoutRuntime,
} from "@/lib/workoutSessionRuntime";

function busyRuntime(): WorkoutRuntime {
  return {
    status: "running",
    path: [{ lat: 37.5, lng: 127, t: 0 }],
    sessionOwnerUid: "runner",
    clientWorkoutId: "run-1",
    nsmWorkout: { startDay: "2026-12-06", reps: [] },
    paceWindow: { baseSec: 0, baseDist: 0, fixAt: 3_000, fixElapsedSec: 3 },
    runStarted: 1,
    pausedAccum: 2,
    pauseStarted: 3,
    autoPaused: true,
    idleAnchor: { timeMs: 4, distanceM: 5 },
    idleCheckDeferredUntil: 6,
    vehicleState: { ...createWorkoutRuntime().vehicleState, tier: "suspect", hasHadGoodFix: true },
    distanceAccum: 7,
    lastPathPoint: { lat: 37.5, lng: 127 },
    lastAppendWallMs: 8,
    lastRawPos: { lat: 37.5, lng: 127 },
    lastPosTime: 9,
    reanchorNext: true,
    watchStartedAt: 10,
    lastGpsFixAt: 11,
    lastWatchRestartAt: 12,
  };
}

describe("workout runtime reset", () => {
  it("returns every field to the initial session-less value", () => {
    const runtime = busyRuntime();
    resetWorkoutRuntime(runtime);
    expect(runtime).toEqual(createWorkoutRuntime());
  });

  it("resets in place so holders of the object see the reset", () => {
    const runtime = busyRuntime();
    const held = runtime;
    resetWorkoutRuntime(runtime);
    expect(held).toBe(runtime);
    expect(held.status).toBe("idle");
    expect(held.sessionOwnerUid).toBeNull();
  });

  it("never shares mutable state between runtimes", () => {
    const a = createWorkoutRuntime();
    const b = createWorkoutRuntime();
    expect(a.path).not.toBe(b.path);
    expect(a.vehicleState).not.toBe(b.vehicleState);
    expect(a.vehicleState.accuracyRecent).not.toBe(b.vehicleState.accuracyRecent);
  });
});

describe("clearWorkoutWatch", () => {
  it("bumps the watcher generation, forgets the start time and stops the watcher", () => {
    let stopped = 0;
    const watchSeq = { current: 4 };
    const stopWatch: { current: (() => void) | null } = { current: () => { stopped++; } };
    const runtimeRef = { current: { ...createWorkoutRuntime(), watchStartedAt: 123 } };
    clearWorkoutWatch({ watchSeq, stopWatch, runtimeRef });
    expect(watchSeq.current).toBe(5);
    expect(runtimeRef.current.watchStartedAt).toBeNull();
    expect(stopWatch.current).toBeNull();
    expect(stopped).toBe(1);
  });
});
