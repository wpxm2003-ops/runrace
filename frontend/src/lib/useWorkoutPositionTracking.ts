"use client";

import type { Dispatch, SetStateAction } from "react";
import type { GeoCoords } from "./backgroundGeo";
import { creditedSegmentMeters, isPathBreak, shouldAppendPoint } from "./workoutPath";
import { computeWorkoutElapsedSec, computeWorkoutSpeedMps } from "./workoutSessionMath";
import { syncWorkoutNsm } from "./workoutSessionTransitions";
import { GPS_PACE_FIX_MAX_AGE_MS } from "./workoutGpsWatchdog";
import type { WorkoutRuntimeRef } from "./workoutSessionRuntime";
import {
  evaluateVehicleTier,
  normalizeGpsAccuracyM,
  pushAccuracySample,
  slideIdleAnchor,
  WORKOUT_START_FIX_MAX_ACCURACY_M,
  type LatLng,
  type VehicleTier,
} from "./workoutTrack";
import type { GeoErrorState } from "./useWorkoutGpsWarmup";

type Options = {
  runtimeRef: WorkoutRuntimeRef;
  isCurrentSessionOwner: () => boolean;
  autoPauseIfIdle: (nowMs: number) => boolean;
  pauseLiveRun: (expectedUid: string) => void;
  sendLivePing: (options?: { force?: boolean }) => void;
  setGeoErrorState: Dispatch<SetStateAction<GeoErrorState | null>>;
  setPosition: Dispatch<SetStateAction<LatLng | null>>;
  setVehicleTier: Dispatch<SetStateAction<VehicleTier>>;
  setPath: Dispatch<SetStateAction<LatLng[]>>;
  setDistanceM: Dispatch<SetStateAction<number>>;
};

/** GPS 좌표 한 건을 차량 판정, 경로 단절, 거리 누적 상태로 반영한다. */
export function createWorkoutPositionTracker({
  runtimeRef,
  isCurrentSessionOwner,
  autoPauseIfIdle,
  pauseLiveRun,
  sendLivePing,
  setGeoErrorState,
  setPosition,
  setVehicleTier,
  setPath,
  setDistanceM,
}: Options) {
  return (coords: GeoCoords) => {
    const rt = runtimeRef.current;
    if (!isCurrentSessionOwner() || rt.status !== "running") return;
    setGeoErrorState(null);
    const now = Date.now();
    rt.lastGpsFixAt = now;
    const accuracyM = normalizeGpsAccuracyM(coords.accuracy);
    const point: LatLng = { lat: coords.latitude, lng: coords.longitude };
    setPosition(point);

    let speedMps = coords.speed ?? null;
    if (speedMps == null && rt.lastRawPos && rt.lastPosTime) {
      speedMps = computeWorkoutSpeedMps(
        rt.lastRawPos,
        point,
        now - rt.lastPosTime,
      );
    }
    const accuracyRecent = pushAccuracySample(
      rt.vehicleState.accuracyRecent,
      now,
      accuracyM,
    );
    const previousTier = rt.vehicleState.tier;
    const vehicle = evaluateVehicleTier({
      speedMps,
      accuracyM,
      nowMs: now,
      state: { ...rt.vehicleState, accuracyRecent },
    });
    rt.vehicleState = {
      tier: vehicle.tier,
      suspectHighSinceMs: vehicle.suspectHighSinceMs,
      confirmedHighSinceMs: vehicle.confirmedHighSinceMs,
      lowSpeedSinceMs: vehicle.lowSpeedSinceMs,
      weakGpsSinceMs: vehicle.weakGpsSinceMs,
      recoveringFromWeakGps: vehicle.recoveringFromWeakGps,
      hasHadGoodFix: vehicle.hasHadGoodFix,
      accuracyRecent: vehicle.accuracyRecent,
    };

    if (previousTier === "normal" && vehicle.tier !== "normal") {
      const ownerUid = rt.sessionOwnerUid;
      if (ownerUid != null) pauseLiveRun(ownerUid);
    } else if (previousTier !== "normal" && vehicle.tier === "normal") {
      sendLivePing({ force: true });
    }
    setVehicleTier(vehicle.tier);

    rt.lastRawPos = point;
    rt.lastPosTime = now;
    const last = rt.lastPathPoint;
    if (autoPauseIfIdle(now)) return;

    const reanchor = vehicle.reanchorNextPoint || rt.reanchorNext;
    const fixAt = coords.fixAtMs ?? now;
    if (vehicle.blockPathPoints || vehicle.blockDistance
      || accuracyM == null || accuracyM > WORKOUT_START_FIX_MAX_ACCURACY_M
      || now - fixAt > GPS_PACE_FIX_MAX_AGE_MS || fixAt > now || !Number.isFinite(fixAt)) {
      rt.paceWindow = null;
    } else if (rt.runStarted != null && (rt.paceWindow == null || fixAt > rt.paceWindow.fixAt)) {
      const fixElapsedSec = computeWorkoutElapsedSec(rt.runStarted, rt.pausedAccum, null, fixAt);
      const previous = rt.paceWindow;
      const continuous = previous && !reanchor && fixAt - previous.fixAt <= GPS_PACE_FIX_MAX_AGE_MS;
      rt.paceWindow = {
        baseSec: continuous ? previous.baseSec : fixElapsedSec,
        baseDist: continuous ? previous.baseDist : rt.distanceAccum,
        fixAt,
        fixElapsedSec,
      };
    }
    if (vehicle.blockPathPoints) return;
    const elapsedMs = rt.runStarted != null
      ? now - rt.runStarted - rt.pausedAccum
      : undefined;
    const timedPoint: LatLng = {
      ...point,
      ...(elapsedMs != null ? { t: elapsedMs } : {}),
    };
    if (!reanchor && last && !shouldAppendPoint(last, timedPoint)) return;

    // 라이브 거리와 경로 기반 계산(km 스플릿·PB 구간·유령·복원 폴백)이 같은 규칙을 쓰게 한다.
    // 거리를 인정하지 않는 점 — 재정박, 안티치트 거리 차단, 120m 넘는 추적 공백 — 은
    // breakBefore로 경로에 남기고, 증분은 경로 쪽과 같은 creditedSegmentMeters로 센다.
    // 그래서 creditedPathDistanceMeters(path)가 언제나 라이브 누적과 같다.
    const breakBefore = last != null
      && (reanchor || vehicle.blockDistance || isPathBreak(last, timedPoint));
    const pointWithTime: LatLng = breakBefore ? { ...timedPoint, breakBefore: true } : timedPoint;
    const increment = last ? creditedSegmentMeters(last, pointWithTime) : 0;
    rt.distanceAccum += increment;
    if (rt.nsmWorkout?.session?.repUnit === "km") syncWorkoutNsm(rt, now);
    rt.lastPathPoint = pointWithTime;
    rt.lastAppendWallMs = now;
    rt.reanchorNext = false;
    if (!vehicle.blockDistance && rt.idleAnchor != null) {
      rt.idleAnchor = slideIdleAnchor(
        rt.idleAnchor,
        now,
        rt.distanceAccum,
        point,
      );
    }
    setPath((previous) => [...previous, pointWithTime]);
    setDistanceM(rt.distanceAccum);
  };
}
