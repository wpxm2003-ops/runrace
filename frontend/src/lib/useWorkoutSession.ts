"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { usePathname } from "next/navigation";
import {
  estimateCalories,
  formatClock,
  idleAutoPauseAt,
  type IdleAnchor,
  type LatLng,
  type VehicleTier,
  geolocationBlockedCode,
  type GeoErrorCode,
  shouldResetIdleAnchorAfterForegroundGap,
  foregroundGapLooksLikeMovement,
  type WorkoutStatus,
} from "./workoutTrack";
import { useWorkoutPersistenceFlush } from "./useWorkoutPersistenceFlush";
import { useUnit } from "./UnitContext";
import { formatPace } from "./units";
import { track } from "./analytics";
import { useWorkoutLiveProgress } from "./useWorkoutLiveProgress";
import {
  useWorkoutGpsWarmup,
  type GeoErrorState,
} from "./useWorkoutGpsWarmup";
import { isWorkoutSessionVisible, resolveWorkoutGeoError } from "./workoutSessionPresentation";
import { useWorkoutRuntimeEffects } from "./useWorkoutRuntimeEffects";
import { useWorkoutSessionRestore } from "./useWorkoutSessionRestore";
import {
  clearWorkoutWatch,
  createWorkoutRuntime,
  resetWorkoutRuntime,
  type WorkoutRuntime,
} from "./workoutSessionRuntime";
import { startWorkoutGpsWatch } from "./workoutGpsWatch";
import { createWorkoutPositionTracker } from "./useWorkoutPositionTracking";
import { useWorkoutSessionControls } from "./useWorkoutSessionControls";
import { inferIdlePauseAt, syncWorkoutNsm } from "./workoutSessionTransitions";

// ── 퍼시스턴스 ────────────────────────────────────────────────────────────────
const GPS_RESTART_DEBOUNCE_MS = 2_000;
/** 공백 원인 확인용 위치 한 점을 기다리는 최대 시간. 그동안 방치 판정을 미룬다. */
const IDLE_GAP_VERIFY_TIMEOUT_MS = 15_000;

type WorkoutSessionAuth = {
  /** Firebase가 확정한 현재 사용자 UID. hint 같은 낙관값은 사용하지 않는다. */
  currentUid: string | null;
  loading: boolean;
  /** 실시간 진행률 핑(인증 필요) 전송용 Firebase User. currentUid와 항상 같은 사용자를 가리킨다. */
  user: User | null;
};

export type { LiveRivalGapEntry } from "./useWorkoutLiveProgress";

// ── 메인 훅 ───────────────────────────────────────────────────────────────────
export function useWorkoutSession(
  bgNotification: { title: string; message: string } | undefined,
  authState: WorkoutSessionAuth,
  geoMessages?: Record<GeoErrorCode, string>,
) {
  const { unit } = useUnit();
  const pathname = usePathname();
  const currentUidRef = useRef(authState.currentUid);
  const authLoadingRef = useRef(authState.loading);
  const authUserRef = useRef(authState.user);
  // 인증 변경과 같은 렌더 안에서 GPS 콜백·액션 가드가 즉시 새 UID를 보게 한다.
  currentUidRef.current = authState.currentUid;
  authLoadingRef.current = authState.loading;
  authUserRef.current = authState.user;
  // ── 기본 상태 ─────────────────────────────────────────────────────────────
  const [status, setStatus] = useState<WorkoutStatus>("idle");
  const [path, setPath] = useState<LatLng[]>([]);
  const [position, setPosition] = useState<LatLng | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [distanceM, setDistanceM] = useState(0);
  /**
   * 로케일이 바뀌면 문구도 따라 바뀌어야 하므로 완성된 문자열이 아니라 코드를 담는다.
   * 예전에는 번역된 문자열을 넣어, 언어를 바꿔도 이미 떠 있는 배너만 이전 언어로 남았다.
   * 네이티브 플러그인이 던진 메시지처럼 번역 대상이 아닌 것만 text로 담는다.
   */
  const [geoErrorState, setGeoErrorState] = useState<GeoErrorState | null>(null);
  // ── 치팅 감지 상태 ────────────────────────────────────────────────────────
  const [vehicleTier, setVehicleTier] = useState<VehicleTier>("normal");
  const [autoPaused, setAutoPaused] = useState(false);

  // ── 런타임 ────────────────────────────────────────────────────────────────
  /**
   * 한 세션의 가변 값(상태 사본·경로·거리·시간·방치 기준점·탈것 감지·워처 시각)을 한 객체로 둔다.
   * 하위 훅에는 이 ref 하나만 넘기고, 리셋은 객체를 제자리에서 초기값으로 덮어쓴다.
   */
  const runtimeRef = useRef<WorkoutRuntime>(createWorkoutRuntime());
  // 아래는 세션 리셋을 넘어 살아남아야 해서 런타임 밖에 둔다.
  const stopWatchRef = useRef<(() => void) | null>(null);
  const restoreAttemptedUidRef = useRef<string | null>(null);
  /** 확인 요청 세대 — 늦게 도착한 응답이 최신 판단을 덮어쓰지 않게 한다. */
  const gapVerifySeqRef = useRef(0);

  // ── 런타임 상태 사본 동기화 ───────────────────────────────────────────────
  useEffect(() => { runtimeRef.current.status = status; }, [status]);
  useEffect(() => { runtimeRef.current.path = path; }, [path]);

  useWorkoutPersistenceFlush(status, autoPaused, runtimeRef);

  const {
    liveRivalGaps,
    sendLivePing,
    pauseLiveRun,
    discardLiveRun,
    clearLiveRivalGaps,
  } = useWorkoutLiveProgress(status, authUserRef, runtimeRef);

  const [gpsAttempt, setGpsAttempt] = useState(0);
  const [permissionObserved, setPermissionObserved] = useState<"granted" | "denied" | "unavailable" | null>(null);
  const warmupFixesRef = useWorkoutGpsWarmup({
    attempt: gpsAttempt,
    authLoading: authState.loading,
    currentUid: authState.currentUid,
    status,
    pathname,
    currentUidRef,
    runtimeRef,
    setPosition,
    setGeoErrorState,
    setPermissionObserved,
  });

  // ── GPS 유틸 ──────────────────────────────────────────────────────────────
  /**
   * 워처 등록 세대 토큰. 네이티브 addWatcher는 비동기(권한 다이얼로그로 수초 걸릴 수 있음)라,
   * 등록이 끝나기 전에 pause/stop/재시작이 오면 clearWatch가 멈출 대상이 아직 없다.
   * 그대로 두면 낡은 워처가 등록 완료 후 영영 살아남는다(배터리·상시 알림 누수).
   * clearWatch가 세대를 올리고, 등록 완료 시 세대가 달라져 있으면 즉시 자기를 해제한다.
   */
  const watchSeqRef = useRef(0);
  const clearWatch = useCallback(() => {
    clearWorkoutWatch({ watchSeq: watchSeqRef, stopWatch: stopWatchRef, runtimeRef });
  }, []);

  /** 현재 확정 인증 사용자가 이 라이브 세션의 소유자인지 원자적으로 확인한다. */
  const isCurrentSessionOwner = useCallback((expectedUid?: string): boolean => {
    const currentUid = currentUidRef.current;
    return (
      !authLoadingRef.current
      && currentUid != null
      && runtimeRef.current.sessionOwnerUid === currentUid
      && (expectedUid == null || expectedUid === currentUid)
    );
  }, []);

  /**
   * 저장소는 건드리지 않고 라이브 상태만 비운다. 인증 계정이 바뀔 때 A의 세션을 먼저
   * A 소유로 일시정지 저장한 뒤 이 함수를 호출해 B 화면·GPS 콜백에서 완전히 분리한다.
   */
  const resetRuntime = useCallback(() => {
    gapVerifySeqRef.current++;
    resetWorkoutRuntime(runtimeRef.current);
    warmupFixesRef.current = [];

    setStatus("idle");
    setPath([]);
    setPosition(null);
    setDistanceM(0);
    setElapsedSec(0);
    setGeoErrorState(null);
    setVehicleTier("normal");
    setAutoPaused(false);
    clearLiveRivalGaps();
  }, [clearLiveRivalGaps, warmupFixesRef]);

  /**
   * 방치 자동 일시정지 — 30분간 100m도 못 나아갔으면 운동 종료를 잊은 것으로 보고
   * 수동 일시정지와 동일한 상태(재개/종료 버튼)로 전환한다. 재개는 사용자가 직접 한다.
   * 일시정지 시각은 앵커(마지막 전진 확인 시각)로 소급해, 방치된 시간이 활동시간·
   * 페이스·기록에 섞이지 않는다. 짧은 휴식(신호 대기·인터벌)은 창에 한참 못 미쳐
   * 절대 발동하지 않는다 — PB·유령 비교는 총 경과시간 기준을 유지한다.
   */
  /** 소급 하한 적용 — 마지막 기록 포인트보다 과거로는 일시정지를 소급하지 않는다(t 역행 방지). */
  const clampIdlePauseAt = useCallback((pausedAt: number): number => {
    const lastWall = runtimeRef.current.lastAppendWallMs;
    return lastWall != null && lastWall > pausedAt ? lastWall : pausedAt;
  }, []);

  const autoPauseIfIdle = useCallback((nowMs: number): boolean => {
    const rt = runtimeRef.current;
    if (
      !isCurrentSessionOwner()
      || rt.status !== "running"
      || rt.idleAnchor == null
    ) {
      return false;
    }
    // 포그라운드 복귀 직후 공백 원인을 확인하는 중이면 판정을 미룬다 — 확인해 보기도 전에
    // 1초 타이머가 먼저 돌아 실제 러닝을 잘라내는 것을 막는다.
    if (nowMs < rt.idleCheckDeferredUntil) return false;
    const pausedAt = inferIdlePauseAt(rt.idleAnchor, nowMs, clampIdlePauseAt);
    if (pausedAt == null) return false;

    rt.pauseStarted = pausedAt;
    rt.autoPaused = true;
    setAutoPaused(true);
    setStatus("paused");
    rt.status = "paused";
    clearWatch();
    // 방치 자동 일시정지 = 종료를 잊은 채 30분 넘게 안 움직인 상태. 라이브 값을 그대로 두면
    // 이 사람이 계속 "러닝 중"으로 보인다 — 가장 오래 남는 경우라 여기서 반드시 해제한다.
    const ownerUid = rt.sessionOwnerUid;
    if (ownerUid != null) pauseLiveRun(ownerUid);
    setElapsedSec(syncWorkoutNsm(rt, nowMs));
    void track("running_auto_pause");
    return true;
  }, [clearWatch, clampIdlePauseAt, isCurrentSessionOwner, pauseLiveRun]);

  const appendPosition = useMemo(() => createWorkoutPositionTracker({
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
    }), [
      autoPauseIfIdle,
      isCurrentSessionOwner,
      pauseLiveRun,
      sendLivePing,
    ]);

  // Provider는 매 렌더마다 새 객체를 넘긴다. 값이 같으면 감시 타이머의 콜백도 유지한다.
  const notificationTitle = bgNotification?.title;
  const notificationMessage = bgNotification?.message;
  const startWatch = useCallback(() => {
    const watchOwnerUid = runtimeRef.current.sessionOwnerUid;
    if (watchOwnerUid == null || !isCurrentSessionOwner(watchOwnerUid)) return;
    const blocked = geolocationBlockedCode();
    if (blocked) {
      setGeoErrorState({ code: blocked });
      return;
    }
    startWorkoutGpsWatch({
      ownerUid: watchOwnerUid,
      watchSequence: watchSeqRef,
      stopWatch: stopWatchRef,
      runtimeRef,
      isCurrentSessionOwner,
      clearWatch,
      appendPosition,
      setGeoErrorState,
      notification: notificationTitle != null && notificationMessage != null
        ? { title: notificationTitle, message: notificationMessage }
        : undefined,
    });
  }, [
    appendPosition,
    clearWatch,
    isCurrentSessionOwner,
    notificationTitle,
    notificationMessage,
  ]);

  const resetIdleAnchor = useCallback((nowMs: number) => {
    const rt = runtimeRef.current;
    if (rt.status !== "running") return;
    rt.idleAnchor = { timeMs: nowMs, distanceM: rt.distanceAccum };
  }, []);

  /**
   * 포그라운드 복귀로 드러난 긴 공백이 실제 이동이었는지 위치 한 점으로 확인한다.
   *
   * <p>결과가 올 때까지 방치 판정을 미룬다 — 1초 타이머가 먼저 돌면 확인해 보기도 전에
   * 자동 일시정지가 걸려버린다. 위치를 못 얻으면 이동한 것으로 보고 리셋한다(진짜 러닝을
   * 자르는 실패가 더 나쁘다). 늦게 도착한 응답은 세대 토큰으로 버린다.
   */
  const verifyForegroundGap = useCallback((anchor: IdleAnchor) => {
    const reference = anchor.position ?? runtimeRef.current.lastPathPoint;
    if (
      reference == null
      || typeof navigator === "undefined"
      || !navigator.geolocation
    ) {
      resetIdleAnchor(Date.now());
      return;
    }
    const seq = ++gapVerifySeqRef.current;
    const ownerUid = runtimeRef.current.sessionOwnerUid;
    const workoutId = runtimeRef.current.clientWorkoutId;
    runtimeRef.current.idleCheckDeferredUntil = Date.now() + IDLE_GAP_VERIFY_TIMEOUT_MS;

    const settle = (moved: boolean) => {
      if (
        seq !== gapVerifySeqRef.current
        || ownerUid == null
        || !isCurrentSessionOwner(ownerUid)
        || workoutId !== runtimeRef.current.clientWorkoutId
      ) return;
      runtimeRef.current.idleCheckDeferredUntil = 0;
      if (moved) resetIdleAnchor(Date.now());
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => settle(foregroundGapLooksLikeMovement(reference, {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
      })),
      () => settle(true),
      { enableHighAccuracy: false, maximumAge: 0, timeout: IDLE_GAP_VERIFY_TIMEOUT_MS },
    );
  }, [isCurrentSessionOwner, resetIdleAnchor]);

  const restartWatch = useCallback((reason: "foreground" | "stale") => {
    const rt = runtimeRef.current;
    if (rt.status !== "running" || !isCurrentSessionOwner()) return;
    const now = Date.now();
    if (
      rt.lastWatchRestartAt != null
      && now - rt.lastWatchRestartAt < GPS_RESTART_DEBOUNCE_MS
    ) {
      return;
    }
    rt.lastWatchRestartAt = now;
    // If the WebView bridge was asleep while locked, its last callback looks
    // identical to a long rest. Reset the idle window on foreground return so
    // the first recovered GPS fix does not falsely auto-pause the workout.
    // A correctly running native watcher keeps lastGpsFixAt fresh, so this is
    // only applied after a real callback gap.
    if (
      reason === "foreground"
      && shouldResetIdleAnchorAfterForegroundGap(now, rt.lastGpsFixAt)
    ) {
      const anchor = rt.idleAnchor;
      // 앵커가 아직 방치 판정에 못 미치면 리셋해도 잃는 게 없다 — 위치 확인 없이 즉시 간다.
      // 이미 판정선을 넘긴 경우에만, 그 공백이 실제 이동이었는지 확인하고 결정한다.
      // 무조건 리셋하면 30분+ 쉬었다 돌아온 세션이 방치 판정을 통째로 건너뛰어
      // 쉰 시간이 운동 시간·페이스에 섞였다.
      if (anchor == null || idleAutoPauseAt(anchor, now) == null) {
        resetIdleAnchor(now);
      } else {
        verifyForegroundGap(anchor);
      }
    }
    // Never join the last pre-suspension point to the first recovered fix.
    rt.reanchorNext = true;
    rt.lastRawPos = null;
    rt.lastPosTime = null;
    startWatch();
    // 백그라운드에서 WebView가 잠들면 주기 타이머도 함께 멈춘다(이 함수의 존재 이유이기도
    // 하다). 신선도 윈도를 넘겼으면 서버는 이미 이 사람을 "안 뛰는 사람"으로 보고 있고,
    // 복귀 후 다음 틱까지 기다리면 최대 60초를 더 그대로 둔다. 재개와 같은 전이로 취급한다.
    sendLivePing({ force: true });
    void track("running_gps_watch_restart", { reason });
  }, [isCurrentSessionOwner, startWatch, resetIdleAnchor, verifyForegroundGap, sendLivePing]);

  useWorkoutRuntimeEffects({
    status,
    runtimeRef,
    restartWatch,
    autoPauseIfIdle,
    setElapsedSec,
  });

  useWorkoutSessionRestore({
    currentUid: authState.currentUid,
    authLoading: authState.loading,
    runtimeRef,
    restoreAttemptedUidRef,
    clampIdlePauseAt,
    clearWatch,
    resetRuntime,
    startWatch,
    setPath,
    setPosition,
    setDistanceM,
    setAutoPaused,
    setElapsedSec,
    setStatus,
  });

  const geoStartBlocked = geoErrorState != null && (
    "pendingPermission" in geoErrorState || ("code" in geoErrorState
      && (geoErrorState.code === "permission" || geoErrorState.code === "unavailable"
        || geoErrorState.code === "insecure"))
  );
  const { start, pause, resume, stop, bindNsmPlan, controlNsmRep } = useWorkoutSessionControls({
    authLoadingRef,
    currentUidRef,
    runtimeRef,
    restoreAttemptedUidRef,
    warmupFixesRef,
    watchSeqRef,
    currentPosition: position,
    geoStartBlocked,
    isCurrentSessionOwner,
    autoPauseIfIdle,
    clampIdlePauseAt,
    startWatch,
    clearWatch,
    sendLivePing,
    pauseLiveRun,
    clearLiveRivalGaps,
    resetRuntime,
    setPath,
    setPosition,
    setDistanceM,
    setElapsedSec,
    setVehicleTier,
    setAutoPaused,
    setStatus,
    setGeoErrorState,
  });

  // Firebase가 로딩 중이거나 세션 소유자가 현재 계정과 달라진 렌더에서는 effect가 워처와
  // 런타임을 정리하기 전이라도 경로·통계·액션 상태를 즉시 숨긴다.
  const sessionVisible = isWorkoutSessionVisible(
    authState.loading,
    authState.currentUid,
    status,
    runtimeRef.current.sessionOwnerUid,
  );
  const visibleStatus = sessionVisible ? status : "idle";
  const visiblePath = sessionVisible ? path : [];
  const visiblePosition = sessionVisible ? position : null;
  const visibleElapsedSec = sessionVisible ? elapsedSec : 0;
  const visibleDistanceM = sessionVisible ? distanceM : 0;
  // ref가 아니라 prop을 읽는다 — 로케일이 바뀌면 이미 떠 있는 배너도 함께 바뀌어야 한다.
  const geoErrorMessage = resolveWorkoutGeoError(geoErrorState, geoMessages);
  const geoSignal: "ready" | "timeout" | "unavailable" | null = !sessionVisible ? null
    : geoErrorState && "code" in geoErrorState && geoErrorState.code !== "permission"
      ? geoErrorState.code === "timeout" ? "timeout" : "unavailable" : visiblePosition ? "ready" : null;

  return {
    status: visibleStatus,
    clientWorkoutId: sessionVisible ? runtimeRef.current.clientWorkoutId : null,
    nsmWorkout: sessionVisible ? runtimeRef.current.nsmWorkout : null,
    paceWindow: visibleStatus === "running" && !geoErrorState ? runtimeRef.current.paceWindow : null,
    geoStartBlocked: sessionVisible && geoStartBlocked,
    path: visiblePath,
    position: visiblePosition,
    elapsedSec: visibleElapsedSec,
    distanceM: visibleDistanceM,
    geoError: sessionVisible ? geoErrorMessage : null,
    permissionObserved: sessionVisible ? permissionObserved : null,
    geoSignal,
    retryGps: () => {
      setGeoErrorState(null);
      setPermissionObserved(null);
      setGpsAttempt((attempt) => attempt + 1);
    },
    vehicleTier: sessionVisible ? vehicleTier : "normal",
    autoPaused: sessionVisible ? autoPaused : false,
    liveRivalGaps: sessionVisible ? liveRivalGaps : [],
    elapsedLabel: formatClock(visibleElapsedSec),
    paceLabel: formatPace(visibleDistanceM, visibleElapsedSec, unit),
    calories: estimateCalories(visibleDistanceM),
    start,
    pause,
    resume,
    stop,
    bindNsmPlan,
    controlNsmRep,
    discardLiveRun,
  };
}
