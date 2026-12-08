"use client";

import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { GeoCoords } from "./backgroundGeo";
import { creditedSegmentMeters, isPathBreak, shouldAppendPoint } from "./workoutPath";
import { computeWorkoutSpeedMps } from "./workoutSessionMath";
import {
  evaluateVehicleTier,
  normalizeGpsAccuracyM,
  pushAccuracySample,
  slideIdleAnchor,
  type IdleAnchor,
  type LatLng,
  type VehicleDetectState,
  type VehicleTier,
  type WorkoutStatus,
} from "./workoutTrack";
import type { GeoErrorState } from "./useWorkoutGpsWarmup";

type PositionRuntime = {
  status: MutableRefObject<WorkoutStatus>;
  sessionOwnerUid: MutableRefObject<string | null>;
  vehicleState: MutableRefObject<VehicleDetectState>;
  lastRawPosition: MutableRefObject<LatLng | null>;
  lastPositionTime: MutableRefObject<number | null>;
  lastPathPoint: MutableRefObject<LatLng | null>;
  lastAppendWallMs: MutableRefObject<number | null>;
  lastGpsFixAt: MutableRefObject<number | null>;
  distanceAccum: MutableRefObject<number>;
  runStarted: MutableRefObject<number | null>;
  pausedAccum: MutableRefObject<number>;
  idleAnchor: MutableRefObject<IdleAnchor | null>;
  reanchorNext: MutableRefObject<boolean>;
};

type Options = {
  runtime: PositionRuntime;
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
  runtime,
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
    if (!isCurrentSessionOwner() || runtime.status.current !== "running") return;
    setGeoErrorState(null);
    const now = Date.now();
    runtime.lastGpsFixAt.current = now;
    const accuracyM = normalizeGpsAccuracyM(coords.accuracy);
    const point: LatLng = { lat: coords.latitude, lng: coords.longitude };
    setPosition(point);

    let speedMps = coords.speed ?? null;
    if (speedMps == null && runtime.lastRawPosition.current && runtime.lastPositionTime.current) {
      speedMps = computeWorkoutSpeedMps(
        runtime.lastRawPosition.current,
        point,
        now - runtime.lastPositionTime.current,
      );
    }
    const accuracyRecent = pushAccuracySample(
      runtime.vehicleState.current.accuracyRecent,
      now,
      accuracyM,
    );
    const previousTier = runtime.vehicleState.current.tier;
    const vehicle = evaluateVehicleTier({
      speedMps,
      accuracyM,
      nowMs: now,
      state: { ...runtime.vehicleState.current, accuracyRecent },
    });
    runtime.vehicleState.current = {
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
      const ownerUid = runtime.sessionOwnerUid.current;
      if (ownerUid != null) pauseLiveRun(ownerUid);
    } else if (previousTier !== "normal" && vehicle.tier === "normal") {
      sendLivePing({ force: true });
    }
    setVehicleTier(vehicle.tier);

    runtime.lastRawPosition.current = point;
    runtime.lastPositionTime.current = now;
    const last = runtime.lastPathPoint.current;
    if (autoPauseIfIdle(now) || vehicle.blockPathPoints) return;

    const reanchor = vehicle.reanchorNextPoint || runtime.reanchorNext.current;
    const elapsedMs = runtime.runStarted.current != null
      ? now - runtime.runStarted.current - runtime.pausedAccum.current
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
    runtime.distanceAccum.current += increment;
    runtime.lastPathPoint.current = pointWithTime;
    runtime.lastAppendWallMs.current = now;
    runtime.reanchorNext.current = false;
    if (!vehicle.blockDistance && runtime.idleAnchor.current != null) {
      runtime.idleAnchor.current = slideIdleAnchor(
        runtime.idleAnchor.current,
        now,
        runtime.distanceAccum.current,
        point,
      );
    }
    setPath((previous) => [...previous, pointWithTime]);
    setDistanceM(runtime.distanceAccum.current);
  };
}
