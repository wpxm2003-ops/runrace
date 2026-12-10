"use client";

import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { track } from "./analytics";
import { clearWorkout } from "./workoutPersistence";
import { createClientWorkoutId } from "./workoutRequestId";
import { computeWorkoutElapsedSec, initialVehicleDetectState } from "./workoutSessionMath";
import { buildWorkoutFinishSnapshot } from "./workoutSessionPresentation";
import type { WorkoutRuntimeRef } from "./workoutSessionRuntime";
import { inferIdlePauseAt, pauseWorkoutRuntime, resumeWorkoutRuntime } from "./workoutSessionTransitions";
import {
  geolocationBlockedCode,
  geolocationErrorCode,
  normalizeGpsAccuracyM,
  pickWorkoutStartSeed,
  slideIdleAnchor,
  WORKOUT_START_FIX_MAX_AGE_MS,
  type LatLng,
  type VehicleTier,
  type WorkoutFinishSnapshot,
  type WorkoutStartFix,
  type WorkoutStatus,
} from "./workoutTrack";
import type { GeoErrorState } from "./useWorkoutGpsWarmup";

type Ref<T> = MutableRefObject<T>;
type Setter<T> = Dispatch<SetStateAction<T>>;

type Options = {
  authLoadingRef: Ref<boolean>;
  currentUidRef: Ref<string | null>;
  runtimeRef: WorkoutRuntimeRef;
  restoreAttemptedUidRef: Ref<string | null>;
  warmupFixesRef: Ref<WorkoutStartFix[]>;
  watchSeqRef: Ref<number>;
  currentPosition: LatLng | null;
  isCurrentSessionOwner: (expectedUid?: string) => boolean;
  autoPauseIfIdle: (nowMs: number) => boolean;
  clampIdlePauseAt: (pausedAt: number) => number;
  startWatch: () => void;
  clearWatch: () => void;
  sendLivePing: (options?: { force?: boolean }) => void;
  pauseLiveRun: (expectedUid: string) => void;
  clearLiveRivalGaps: () => void;
  resetRuntime: () => void;
  setPath: Setter<LatLng[]>;
  setPosition: Setter<LatLng | null>;
  setDistanceM: Setter<number>;
  setElapsedSec: Setter<number>;
  setVehicleTier: Setter<VehicleTier>;
  setAutoPaused: Setter<boolean>;
  setStatus: Setter<WorkoutStatus>;
  setGeoErrorState: Setter<GeoErrorState | null>;
};

/** 사용자가 호출하는 시작·일시정지·재개·종료 전이를 한곳에서 관리한다. */
export function useWorkoutSessionControls(options: Options) {
  const {
    authLoadingRef, currentUidRef, runtimeRef, restoreAttemptedUidRef, warmupFixesRef,
    watchSeqRef, currentPosition, isCurrentSessionOwner, autoPauseIfIdle, clampIdlePauseAt,
    startWatch, clearWatch, sendLivePing, pauseLiveRun, clearLiveRivalGaps, resetRuntime,
    setPath, setPosition, setDistanceM, setElapsedSec, setVehicleTier, setAutoPaused,
    setStatus, setGeoErrorState,
  } = options;

  const start = useCallback((expectedUid: string): boolean => {
    const rt = runtimeRef.current;
    if (
      authLoadingRef.current
      || expectedUid !== currentUidRef.current
      || currentUidRef.current == null
      || rt.status !== "idle"
    ) return false;

    const blocked = geolocationBlockedCode();
    if (blocked) {
      setGeoErrorState({ code: blocked });
      return false;
    }
    const now = Date.now();
    const startSeed = pickWorkoutStartSeed(warmupFixesRef.current, expectedUid, now);
    warmupFixesRef.current = [];
    const initialPath = startSeed ? [startSeed] : [];
    rt.sessionOwnerUid = expectedUid;
    rt.clientWorkoutId = createClientWorkoutId();
    restoreAttemptedUidRef.current = expectedUid;
    setPath(initialPath);
    rt.path = initialPath;
    rt.distanceAccum = 0;
    rt.lastPathPoint = startSeed;
    rt.lastAppendWallMs = startSeed ? now : null;
    rt.reanchorNext = false;
    setDistanceM(0);
    setElapsedSec(0);
    rt.vehicleState = initialVehicleDetectState();
    setVehicleTier("normal");
    rt.pausedAccum = 0;
    rt.pauseStarted = null;
    rt.runStarted = now;
    rt.autoPaused = false;
    rt.idleAnchor = startSeed
      ? slideIdleAnchor({ timeMs: now, distanceM: 0 }, now, 0, startSeed)
      : { timeMs: now, distanceM: 0 };
    setAutoPaused(false);
    rt.lastRawPos = startSeed;
    rt.lastPosTime = startSeed ? now : null;
    setStatus("running");
    rt.status = "running";
    if (startSeed) setPosition(startSeed);
    startWatch();
    sendLivePing({ force: true });
    const seedWatchSequence = watchSeqRef.current;
    void track("running_start");

    if (startSeed) return true;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const current = runtimeRef.current;
        if (
          watchSeqRef.current !== seedWatchSequence
          || !isCurrentSessionOwner(expectedUid)
          || current.status !== "running"
          || current.lastPathPoint != null
        ) return;

        const receivedAtMs = Date.now();
        const selected = pickWorkoutStartSeed([{
          ownerUid: expectedUid,
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyM: normalizeGpsAccuracyM(position.coords.accuracy),
          fixAtMs: position.timestamp,
          receivedAtMs,
        }], expectedUid, receivedAtMs);
        if (!selected) return;
        const point: LatLng = {
          ...selected,
          t: current.runStarted != null ? receivedAtMs - current.runStarted : 0,
        };
        setPosition(point);
        current.lastPathPoint = point;
        current.lastAppendWallMs = receivedAtMs;
        current.lastRawPos = point;
        current.lastPosTime = receivedAtMs;
        current.idleAnchor = slideIdleAnchor(
          { timeMs: current.runStarted ?? receivedAtMs, distanceM: 0 },
          receivedAtMs,
          0,
          point,
        );
        current.path = [point];
        setPath([point]);
      },
      (error) => {
        if (
          watchSeqRef.current === seedWatchSequence
          && isCurrentSessionOwner(expectedUid)
          && runtimeRef.current.status === "running"
        ) setGeoErrorState({ code: geolocationErrorCode(error) });
      },
      { enableHighAccuracy: true, maximumAge: WORKOUT_START_FIX_MAX_AGE_MS, timeout: 15_000 },
    );
    return true;
  }, [
    authLoadingRef, currentUidRef, isCurrentSessionOwner, restoreAttemptedUidRef, runtimeRef,
    sendLivePing, setAutoPaused, setDistanceM, setElapsedSec, setGeoErrorState, setPath,
    setPosition, setStatus, setVehicleTier, startWatch, warmupFixesRef, watchSeqRef,
  ]);

  const pause = useCallback((expectedUid: string) => {
    const rt = runtimeRef.current;
    if (!isCurrentSessionOwner(expectedUid) || rt.status !== "running") return;
    const now = Date.now();
    if (autoPauseIfIdle(now)) return;
    pauseWorkoutRuntime(rt, now);
    setAutoPaused(false);
    setStatus("paused");
    clearWatch();
    pauseLiveRun(expectedUid);
    void track("running_pause");
    if (rt.runStarted) {
      setElapsedSec(computeWorkoutElapsedSec(rt.runStarted, rt.pausedAccum, rt.pauseStarted));
    }
  }, [
    autoPauseIfIdle, clearWatch, isCurrentSessionOwner, pauseLiveRun, runtimeRef,
    setAutoPaused, setElapsedSec, setStatus,
  ]);

  const resume = useCallback((expectedUid: string) => {
    if (!isCurrentSessionOwner(expectedUid) || runtimeRef.current.status !== "paused") return;
    resumeWorkoutRuntime(runtimeRef.current, Date.now());
    setAutoPaused(false);
    setVehicleTier("normal");
    setStatus("running");
    startWatch();
    sendLivePing({ force: true });
  }, [
    isCurrentSessionOwner, runtimeRef, sendLivePing, setAutoPaused, setStatus, setVehicleTier,
    startWatch,
  ]);

  const stop = useCallback((
    expectedUid: string,
    prepareFinish?: (snapshot: WorkoutFinishSnapshot) => boolean,
  ): WorkoutFinishSnapshot | null => {
    const rt = runtimeRef.current;
    if (
      !isCurrentSessionOwner(expectedUid)
      || rt.status === "idle"
      || rt.runStarted == null
    ) return null;

    const now = Date.now();
    const inferredPause = rt.status === "running" && rt.idleAnchor != null
      ? inferIdlePauseAt(rt.idleAnchor, now, clampIdlePauseAt)
      : null;
    const pauseStartedAt = inferredPause ?? rt.pauseStarted;
    const endedAt = (inferredPause != null || rt.autoPaused) ? pauseStartedAt ?? now : now;
    const snapshot = buildWorkoutFinishSnapshot({
      clientWorkoutId: rt.clientWorkoutId ?? createClientWorkoutId(),
      runStartedAt: rt.runStarted,
      pausedAccumMs: rt.pausedAccum,
      pauseStartedAt,
      endedAtMs: endedAt,
      distanceM: rt.distanceAccum,
      path: rt.path,
      position: currentPosition,
    });

    // 디스크에 종료본을 보관한 뒤 진행 중 스냅샷과 워처를 정리한다.
    if (prepareFinish && !prepareFinish(snapshot)) return null;
    clearWatch();
    clearLiveRivalGaps();
    pauseLiveRun(expectedUid);
    clearWorkout(rt.runStarted ?? undefined);
    restoreAttemptedUidRef.current = expectedUid;
    resetRuntime();
    return snapshot;
  }, [
    clampIdlePauseAt, clearLiveRivalGaps, clearWatch, currentPosition, isCurrentSessionOwner,
    pauseLiveRun, resetRuntime, restoreAttemptedUidRef, runtimeRef,
  ]);

  return { start, pause, resume, stop };
}
