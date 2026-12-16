"use client";

import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { Capacitor } from "@capacitor/core";
import { waitForNativePermissions } from "./nativePermissions";
import type { WorkoutRuntime } from "./workoutSessionRuntime";
import {
  geolocationBlockedCode,
  geolocationErrorCode,
  normalizeGpsAccuracyM,
  type GeoErrorCode,
  type LatLng,
  type WorkoutStartFix,
  type WorkoutStatus,
} from "./workoutTrack";

const WARMUP_FIX_BUFFER_SIZE = 6;

type MutableRef<T> = { current: T };

export type GeoErrorState = { code: GeoErrorCode } | { text: string } | { pendingPermission: true };

type WorkoutGpsWarmupInput = {
  attempt?: number;
  authLoading: boolean;
  currentUid: string | null;
  status: WorkoutStatus;
  pathname: string;
  currentUidRef: MutableRef<string | null>;
  runtimeRef: MutableRef<Pick<WorkoutRuntime, "status">>;
  setPosition: Dispatch<SetStateAction<LatLng | null>>;
  setGeoErrorState: Dispatch<SetStateAction<GeoErrorState | null>>;
  setPermissionObserved: (permission: "granted" | "denied" | "unavailable") => void;
};

/** 운동 화면의 idle 상태에서 GPS를 미리 데우고, 시작점 후보를 짧게 보관한다. */
export function useWorkoutGpsWarmup({
  attempt,
  authLoading,
  currentUid,
  status,
  pathname,
  currentUidRef,
  runtimeRef,
  setPosition,
  setGeoErrorState,
  setPermissionObserved,
}: WorkoutGpsWarmupInput) {
  const warmupFixesRef = useRef<WorkoutStartFix[]>([]);

  useEffect(() => {
    if (authLoading || currentUid == null || status !== "idle" || pathname !== "/workout") {
      return;
    }
    let cancelled = false;
    let watchId: number | null = null;
    let permission: PermissionStatus | undefined;
    const warmupUid = currentUid;
    warmupFixesRef.current = [];
    const isCurrent = () => !cancelled
      && currentUidRef.current === warmupUid && runtimeRef.current.status === "idle";

    function onPermissionChange(event?: Event) {
      if (!isCurrent()) return;
      if (permission?.state === "denied") {
        setPermissionObserved("denied");
        setGeoErrorState({ code: "permission" });
      } else if (permission?.state === "prompt" && !Capacitor.isNativePlatform()) {
        setGeoErrorState({ pendingPermission: true });
      } else {
        if (permission?.state === "granted") setPermissionObserved("granted");
        setGeoErrorState((error) => error && (
          "pendingPermission" in error || (event && "code" in error && error.code === "permission")
        ) ? null : error);
      }
    }

    async function warmUp() {
      const blocked = geolocationBlockedCode();
      if (blocked) {
        setPermissionObserved("unavailable");
        setGeoErrorState({ code: blocked });
        return;
      }
      if (Capacitor.isNativePlatform()) await waitForNativePermissions();
      if (cancelled || typeof navigator === "undefined" || !navigator.geolocation) return;

      void navigator.permissions?.query({ name: "geolocation" }).then((result) => {
        if (!isCurrent()) return;
        permission = result;
        permission.addEventListener("change", onPermissionChange);
        onPermissionChange();
      }).catch(() => {});

      watchId = navigator.geolocation.watchPosition(
        (position) => {
          if (!isCurrent() || permission?.state === "denied") return;
          setPermissionObserved("granted");

          const receivedAtMs = Date.now();
          warmupFixesRef.current = [
            ...warmupFixesRef.current,
            {
              ownerUid: warmupUid,
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              accuracyM: normalizeGpsAccuracyM(position.coords.accuracy),
              fixAtMs: position.timestamp,
              receivedAtMs,
            },
          ].slice(-WARMUP_FIX_BUFFER_SIZE);
          setPosition({ lat: position.coords.latitude, lng: position.coords.longitude });
          setGeoErrorState(null);
        },
        (error) => {
          if (!isCurrent()) return;
          const code = geolocationErrorCode(error);
          if (code === "permission") setPermissionObserved("denied");
          setGeoErrorState({ code });
        },
        { enableHighAccuracy: true, maximumAge: 1_000, timeout: 30_000 },
      );
    }

    void warmUp();
    return () => {
      cancelled = true;
      permission?.removeEventListener("change", onPermissionChange);
      warmupFixesRef.current = [];
      if (watchId != null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [
    attempt,
    authLoading,
    currentUid,
    currentUidRef,
    pathname,
    runtimeRef,
    setGeoErrorState,
    setPermissionObserved,
    setPosition,
    status,
  ]);

  return warmupFixesRef;
}
