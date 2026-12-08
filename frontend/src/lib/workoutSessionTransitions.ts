import {
  idleAutoPauseAt,
  type IdleAnchor,
  type LatLng,
  type VehicleDetectState,
  type WorkoutStatus,
} from "./workoutTrack";
import { initialVehicleDetectState } from "./workoutSessionMath";
import type { PersistedWorkout } from "./workoutPersistence";

type Ref<T> = { current: T };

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

export type PersistedWorkoutRefs = {
  clientWorkoutIdRef: Ref<string | null>;
  pathRef: Ref<LatLng[]>;
  distanceAccumRef: Ref<number>;
  pausedAccumRef: Ref<number>;
  pauseStartedRef: Ref<number | null>;
  idleAnchorRef: Ref<IdleAnchor | null>;
  autoPausedRef: Ref<boolean>;
};

/** 진행 중 런의 저장 스냅샷(savedAt 제외)을 런타임 ref에서 만든다. */
export function buildPersistedWorkout(
  ownerUid: string,
  status: "running" | "paused",
  runStartedAt: number,
  refs: PersistedWorkoutRefs,
): Omit<PersistedWorkout, "savedAt"> {
  return {
    ownerUid,
    clientWorkoutId: refs.clientWorkoutIdRef.current ?? undefined,
    status,
    path: refs.pathRef.current,
    distanceM: refs.distanceAccumRef.current,
    runStartedAt,
    pausedAccumMs: refs.pausedAccumRef.current,
    pauseStartedAt: refs.pauseStartedRef.current,
    idleAnchor: refs.idleAnchorRef.current ?? undefined,
    autoPaused: refs.autoPausedRef.current,
  };
}

export type PauseTransitionRefs = {
  pauseStarted: Ref<number | null>;
  pausedAccum: Ref<number>;
  autoPaused: Ref<boolean>;
  status: Ref<WorkoutStatus>;
};

export function pauseWorkoutRuntime(refs: PauseTransitionRefs, nowMs: number) {
  refs.pauseStarted.current = nowMs;
  refs.autoPaused.current = false;
  refs.status.current = "paused";
}

export function resumeWorkoutRuntime(refs: PauseTransitionRefs & {
  idleAnchor: Ref<{ timeMs: number; distanceM: number } | null>;
  distanceAccum: Ref<number>;
  vehicleState: Ref<VehicleDetectState>;
  reanchorNext: Ref<boolean>;
  lastRawPos: Ref<LatLng | null>;
  lastPosTime: Ref<number | null>;
}, nowMs: number) {
  if (refs.pauseStarted.current != null) {
    refs.pausedAccum.current += nowMs - refs.pauseStarted.current;
    refs.pauseStarted.current = null;
  }
  refs.autoPaused.current = false;
  refs.idleAnchor.current = { timeMs: nowMs, distanceM: refs.distanceAccum.current };
  refs.vehicleState.current = initialVehicleDetectState();
  refs.reanchorNext.current = true;
  refs.lastRawPos.current = null;
  refs.lastPosTime.current = null;
  refs.status.current = "running";
}
