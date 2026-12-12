import { idleAutoPauseAt, type IdleAnchor } from "./workoutTrack";
import { computeWorkoutElapsedSec, initialVehicleDetectState } from "./workoutSessionMath";
import { reconcileNsmWorkout } from "./nsmSessionProgress";
import type { PersistedWorkout } from "./workoutPersistence";
import type { WorkoutRuntime } from "./workoutSessionRuntime";

export function syncWorkoutNsm(runtime: WorkoutRuntime, nowMs = Date.now()): number {
  const elapsedSec = runtime.runStarted == null ? 0 : computeWorkoutElapsedSec(
    runtime.runStarted, runtime.pausedAccum, runtime.pauseStarted, nowMs,
  );
  if (runtime.nsmWorkout) {
    runtime.nsmWorkout = reconcileNsmWorkout(runtime.nsmWorkout, elapsedSec, runtime.distanceAccum);
  }
  return elapsedSec;
}

/**
 * 방치 자동 일시정지를 소급할 시각. 앵커가 없거나 아직 방치로 볼 수 없으면 null.
 * clamp는 마지막 기록 포인트보다 과거로 소급하지 않게 하는 하한 보정이다.
 */
export function inferIdlePauseAt(
  anchor: IdleAnchor | null,
  nowMs: number,
  clamp: (timeMs: number) => number,
): number | null {
  if (anchor == null) return null;
  const inferred = idleAutoPauseAt(anchor, nowMs);
  return inferred != null ? clamp(inferred) : null;
}

/** 진행 중 런의 저장 스냅샷(savedAt 제외)을 런타임에서 만든다. */
export function buildPersistedWorkout(
  ownerUid: string,
  status: "running" | "paused",
  runStartedAt: number,
  runtime: WorkoutRuntime,
): Omit<PersistedWorkout, "savedAt"> {
  return {
    ownerUid,
    clientWorkoutId: runtime.clientWorkoutId ?? undefined,
    ...(runtime.nsmWorkout && { nsmWorkout: runtime.nsmWorkout }),
    status,
    path: runtime.path,
    distanceM: runtime.distanceAccum,
    runStartedAt,
    pausedAccumMs: runtime.pausedAccum,
    pauseStartedAt: runtime.pauseStarted,
    idleAnchor: runtime.idleAnchor ?? undefined,
    autoPaused: runtime.autoPaused,
  };
}

export function pauseWorkoutRuntime(runtime: WorkoutRuntime, nowMs: number) {
  runtime.pauseStarted = nowMs;
  runtime.autoPaused = false;
  runtime.status = "paused";
}

export function resumeWorkoutRuntime(runtime: WorkoutRuntime, nowMs: number) {
  if (runtime.pauseStarted != null) {
    runtime.pausedAccum += nowMs - runtime.pauseStarted;
    runtime.pauseStarted = null;
  }
  runtime.autoPaused = false;
  runtime.idleAnchor = { timeMs: nowMs, distanceM: runtime.distanceAccum };
  runtime.vehicleState = initialVehicleDetectState();
  runtime.reanchorNext = true;
  runtime.lastRawPos = null;
  runtime.lastPosTime = null;
  runtime.status = "running";
}
