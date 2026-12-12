"use client";

import { useCallback, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { track } from "./analytics";
import { clearWorkout, saveWorkout } from "./workoutPersistence";
import { createClientWorkoutId } from "./workoutRequestId";
import { computeWorkoutElapsedSec, initialVehicleDetectState } from "./workoutSessionMath";
import { createNsmWorkout, nsmPhase, nsmPrescription, reconcileNsmWorkout, skipNsmRep, startNsmReps, type NsmWorkout } from "./nsmSessionProgress";
import type { TrainingPlan } from "./api/types";
import { buildWorkoutFinishSnapshot } from "./workoutSessionPresentation";
import type { WorkoutRuntimeRef } from "./workoutSessionRuntime";
import { buildPersistedWorkout, inferIdlePauseAt, pauseWorkoutRuntime, resumeWorkoutRuntime, syncWorkoutNsm } from "./workoutSessionTransitions";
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
  geoStartBlocked: boolean;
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
    watchSeqRef, currentPosition, geoStartBlocked, isCurrentSessionOwner, autoPauseIfIdle, clampIdlePauseAt,
    startWatch, clearWatch, sendLivePing, pauseLiveRun, clearLiveRivalGaps, resetRuntime,
    setPath, setPosition, setDistanceM, setElapsedSec, setVehicleTier, setAutoPaused,
    setStatus, setGeoErrorState,
  } = options;

  const [, refreshNsm] = useState(0);

  const start = useCallback((expectedUid: string, plan?: TrainingPlan | null): boolean => {
    const rt = runtimeRef.current;
    if (
      authLoadingRef.current
      || expectedUid !== currentUidRef.current
      || currentUidRef.current == null
      || rt.status !== "idle"
      || geoStartBlocked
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
    rt.nsmWorkout = createNsmWorkout(now, plan);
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
    authLoadingRef, currentUidRef, geoStartBlocked, isCurrentSessionOwner, restoreAttemptedUidRef, runtimeRef,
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
    setElapsedSec(syncWorkoutNsm(rt, now));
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
    prepareFinish?: (snapshot: WorkoutFinishSnapshot, nsmWorkout: NsmWorkout | null) => boolean,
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
    const elapsed = computeWorkoutElapsedSec(rt.runStarted, rt.pausedAccum, pauseStartedAt, endedAt);
    const nsmWorkout = rt.nsmWorkout && reconcileNsmWorkout(rt.nsmWorkout, elapsed, rt.distanceAccum);
    if (prepareFinish && !prepareFinish(snapshot, nsmWorkout)) return null;
    clearWatch();
    clearLiveRivalGaps();
    pauseLiveRun(expectedUid);
    clearWorkout(rt.runStarted, expectedUid, rt.clientWorkoutId);
    restoreAttemptedUidRef.current = expectedUid;
    resetRuntime();
    return snapshot;
  }, [
    clampIdlePauseAt, clearLiveRivalGaps, clearWatch, currentPosition, isCurrentSessionOwner,
    pauseLiveRun, resetRuntime, restoreAttemptedUidRef, runtimeRef,
  ]);

  const bindNsmPlan = useCallback((uid: string, id: string, plan: TrainingPlan | null) => {
    const rt = runtimeRef.current;
    const workout = rt.nsmWorkout;
    if (!isCurrentSessionOwner(uid) || rt.clientWorkoutId !== id || !workout
      || workout.session !== undefined || rt.runStarted == null || rt.status === "idle") return;
    const updatedAt = Date.parse(plan?.updatedAt ?? "");
    const existedAtStart = Number.isFinite(updatedAt) && updatedAt <= rt.runStarted;
    rt.nsmWorkout = { ...workout, session: existedAtStart ? nsmPrescription(plan, workout.startDay) : null };
    saveWorkout(buildPersistedWorkout(uid, rt.status, rt.runStarted, rt));
    refreshNsm((revision) => revision + 1);
  }, [isCurrentSessionOwner, runtimeRef]);

  const controlNsmRep = useCallback((uid: string, id: string, action: "start" | "skip", rep: number) => {
    const rt = runtimeRef.current;
    if (!isCurrentSessionOwner(uid) || rt.clientWorkoutId !== id
      || rt.status !== "running" || rt.runStarted == null) return;
    const now = Date.now();
    if (autoPauseIfIdle(now)) return;
    const elapsedSec = syncWorkoutNsm(rt, now);
    const workout = rt.nsmWorkout;
    if (!workout?.session) return;
    const phase = nsmPhase(workout);
    if (action === "start" && phase === "ready") {
      rt.nsmWorkout = startNsmReps(workout, elapsedSec, rt.distanceAccum);
    } else if (action === "skip" && phase === "work" && workout.reps.length === rep) {
      rt.nsmWorkout = skipNsmRep(workout, elapsedSec);
      syncWorkoutNsm(rt, now);
    } else {
      setElapsedSec(elapsedSec);
      return;
    }
    setElapsedSec(elapsedSec);
    saveWorkout(buildPersistedWorkout(uid, rt.status, rt.runStarted, rt));
    refreshNsm((revision) => revision + 1);
  }, [autoPauseIfIdle, isCurrentSessionOwner, runtimeRef, setElapsedSec]);

  return { start, pause, resume, stop, bindNsmPlan, controlNsmRep };
}
