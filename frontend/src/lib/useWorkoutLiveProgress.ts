"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import type { LiveRivalGap } from "@/lib/api/types";
import { clearLiveProgress, pauseLiveProgress, postLiveProgress } from "@/lib/api/challenges";
import { isLatestLiveProgressResponse } from "./liveProgressFreshness";
import { computeWorkoutElapsedSec } from "./workoutSessionMath";
import type { WorkoutRuntimeRef } from "./workoutSessionRuntime";
import type { WorkoutStatus } from "./workoutTrack";

const LIVE_PING_INTERVAL_MS = 60_000;

type MutableRef<T> = { current: T };

export type LiveRivalGapEntry = LiveRivalGap & { challengeId: number };

/**
 * 서버의 실시간 레이스 진행률만 담당한다.
 * GPS 수집과 세션 상태 전이는 호출자가 소유하고, 이 훅은 현재 스냅샷을 읽어 순서가 보장된
 * 핑·일시정지·폐기 요청으로 변환한다.
 */
export function useWorkoutLiveProgress(
  status: WorkoutStatus,
  authUserRef: MutableRef<User | null>,
  runtimeRef: WorkoutRuntimeRef,
) {
  const [liveRivalGaps, setLiveRivalGaps] = useState<LiveRivalGapEntry[]>([]);
  const pendingRef = useRef(0);
  const sentAtRef = useRef(0);

  const nextSentAt = useCallback(() => {
    const next = Math.max(Date.now(), sentAtRef.current + 1);
    sentAtRef.current = next;
    return next;
  }, []);

  const sendLivePing = useCallback((opts?: { force?: boolean }) => {
    if (!opts?.force && pendingRef.current > 0) return;
    pendingRef.current++;
    void (async () => {
      const rt = runtimeRef.current;
      const ownerUid = rt.sessionOwnerUid;
      const clientWorkoutId = rt.clientWorkoutId;
      const user = authUserRef.current;
      if (
        rt.status !== "running"
        || ownerUid == null
        || clientWorkoutId == null
        || user == null
        || user.uid !== ownerUid
        || rt.vehicleState.tier !== "normal"
        || rt.autoPaused
      ) {
        return;
      }

      const elapsedSec = Math.max(
        1,
        computeWorkoutElapsedSec(
          rt.runStarted ?? Date.now(),
          rt.pausedAccum,
          rt.pauseStarted,
        ),
      );
      const sentAt = nextSentAt();
      const response = await postLiveProgress(
        Math.round(rt.distanceAccum),
        elapsedSec,
        sentAt,
        clientWorkoutId,
        user,
      );
      // 응답을 기다리는 사이 바뀌었을 수 있으니 런타임을 다시 읽는다.
      if (
        runtimeRef.current.sessionOwnerUid !== ownerUid
        || runtimeRef.current.status !== "running"
        || !isLatestLiveProgressResponse(
          clientWorkoutId,
          sentAt,
          runtimeRef.current.clientWorkoutId,
          sentAtRef.current,
        )
      ) return;

      setLiveRivalGaps(
        response.challenges.flatMap((challenge) =>
          challenge.rivalGaps.map((gap) => ({ ...gap, challengeId: challenge.challengeId })),
        ),
      );
    })().catch(() => {}).finally(() => {
      pendingRef.current--;
    });
  }, [authUserRef, nextSentAt, runtimeRef]);

  const pauseLiveRun = useCallback((expectedUid: string) => {
    const user = authUserRef.current;
    if (user == null || user.uid !== expectedUid) return;
    void pauseLiveProgress(user, nextSentAt()).catch(() => {});
  }, [authUserRef, nextSentAt]);

  const discardLiveRun = useCallback((expectedUid: string) => {
    const user = authUserRef.current;
    if (user == null || user.uid !== expectedUid) return;
    setLiveRivalGaps([]);
    void clearLiveProgress(user, nextSentAt()).catch(() => {});
  }, [authUserRef, nextSentAt]);

  const clearLiveRivalGaps = useCallback(() => setLiveRivalGaps([]), []);

  useEffect(() => {
    if (status !== "running") return;
    const timer = setInterval(sendLivePing, LIVE_PING_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [status, sendLivePing]);

  return {
    liveRivalGaps,
    sendLivePing,
    pauseLiveRun,
    discardLiveRun,
    clearLiveRivalGaps,
  };
}
