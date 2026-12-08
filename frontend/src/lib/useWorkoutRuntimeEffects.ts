import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { computeWorkoutElapsedSec } from "./workoutSessionMath";
import { shouldRestartGpsWatch, type WorkoutStatus } from "./workoutTrack";

const GPS_WATCHDOG_POLL_MS = 5_000;

type Cell<T> = { current: T };

type RuntimeEffectsInput = {
  status: WorkoutStatus;
  statusRef: Cell<WorkoutStatus>;
  watchStartedAtRef: Cell<number | null>;
  lastGpsFixAtRef: Cell<number | null>;
  runStartedRef: Cell<number | null>;
  pausedAccumRef: Cell<number>;
  pauseStartedRef: Cell<number | null>;
  restartWatch: (reason: "foreground" | "stale") => void;
  autoPauseIfIdle: (nowMs: number) => boolean;
  setElapsedSec: (elapsedSec: number) => void;
};

/** 포그라운드 복귀, GPS 무응답 감시, 경과시간 갱신의 수명주기를 한곳에서 관리한다. */
export function useWorkoutRuntimeEffects({
  status,
  statusRef,
  watchStartedAtRef,
  lastGpsFixAtRef,
  runStartedRef,
  pausedAccumRef,
  pauseStartedRef,
  restartWatch,
  autoPauseIfIdle,
  setElapsedSec,
}: RuntimeEffectsInput) {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    let listener: { remove: () => Promise<void> } | undefined;

    void import("@capacitor/app").then(async ({ App }) => {
      if (cancelled) return;
      listener = await App.addListener("appStateChange", ({ isActive }) => {
        if (!cancelled && isActive) restartWatch("foreground");
      });
      if (cancelled) void listener.remove();
    });

    return () => {
      cancelled = true;
      void listener?.remove();
    };
  }, [restartWatch]);

  // 웹·PWA에는 appStateChange가 없다. 화면이 잠기면 브라우저가 위치 감시를 멈추는데,
  // 복귀 처리를 안 하면 잠금 전 마지막 점과 복귀 후 첫 점이 직선으로 이어져 그 사이
  // 이동이 통째로 거리에 더해진다. 페이지가 다시 보이면 네이티브와 같은 복귀 처리를 한다.
  // 네이티브 WebView도 visibilitychange를 낼 수 있어, 두 번 처리하지 않게 웹에서만 듣는다.
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") restartWatch("foreground");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [restartWatch]);

  useEffect(() => {
    if (status !== "running") return;
    const id = window.setInterval(() => {
      if (document.hidden || statusRef.current !== "running") return;
      if (shouldRestartGpsWatch(
        Date.now(),
        watchStartedAtRef.current,
        lastGpsFixAtRef.current,
      )) {
        restartWatch("stale");
      }
    }, GPS_WATCHDOG_POLL_MS);
    return () => clearInterval(id);
  }, [status, statusRef, watchStartedAtRef, lastGpsFixAtRef, restartWatch]);

  useEffect(() => {
    if (status !== "running") return;
    const id = window.setInterval(() => {
      if (!runStartedRef.current) return;
      if (autoPauseIfIdle(Date.now())) return;
      setElapsedSec(computeWorkoutElapsedSec(
        runStartedRef.current,
        pausedAccumRef.current,
        pauseStartedRef.current,
      ));
    }, 1000);
    return () => clearInterval(id);
  }, [
    status,
    runStartedRef,
    pausedAccumRef,
    pauseStartedRef,
    autoPauseIfIdle,
    setElapsedSec,
  ]);
}
