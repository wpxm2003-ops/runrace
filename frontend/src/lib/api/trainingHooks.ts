import type { User } from "firebase/auth";
import { useEffect, useRef } from "react";
import useSWR from "swr";
import { currentAuthGeneration } from "@/lib/accessToken";
import { ApiError, isRetryableApiError } from "./apiError";
import {
  fetchNsmBlockReport,
  fetchNsmMyReport,
  fetchNsmWeeklyProgress,
  fetchTrainingPlan,
  TrainingPlanTimeoutError,
} from "./training";
import { PRIVATE_RESPONSE_CONFIG } from "./hookConfig";
import { appMutate } from "@/lib/swrMutate";

export type TrainingPlanStatus = "loading" | "ready" | "unavailable" | "timeout" | "auth";

/** 내 활성 NSM 훈련 플랜. */
export function useTrainingPlan(user: User | null) {
  const uid = user?.uid;
  const generation = currentAuthGeneration();
  const lookup = useSWR(
    uid ? (["training-plan", uid, generation] as const) : null,
    () => fetchTrainingPlan(user!),
    { ...PRIVATE_RESPONSE_CONFIG, shouldRetryOnError: false, revalidateOnReconnect: false },
  );
  const { data, error, isValidating, mutate } = lookup;
  const recovery = useRef({ uid, generation, visibility: false, online: false });

  useEffect(() => {
    if (recovery.current.uid !== uid || recovery.current.generation !== generation || !error) {
      recovery.current = { uid, generation, visibility: false, online: false };
    }
    if (!uid || !error || isValidating || error instanceof SyntaxError || !isRetryableApiError(error)) return;

    function recover(source: "visibility" | "online") {
      if (document.visibilityState !== "visible" || !navigator.onLine || recovery.current[source]) return;
      recovery.current[source] = true;
      void mutate();
    }

    const onVisible = () => recover("visibility");
    const onOnline = () => recover("online");
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [uid, generation, error, isValidating, mutate]);

  let status: TrainingPlanStatus = "ready";
  if (uid) {
    if (isValidating || (!error && data === undefined)) status = "loading";
    else if (error instanceof TrainingPlanTimeoutError) status = "timeout";
    else if (error instanceof ApiError && error.status === 401) status = "auth";
    else if (error) status = "unavailable";
  }
  return { ...lookup, status, retry: () => { if (!isValidating) void mutate(); } };
}

/** 이번 주 sub-T 진척 — NSM 코치 화면의 "이번 주 N/M 완료" 표시용. */
export function useNsmWeeklyProgress(user: User | null) {
  return useSWR(
    user ? (["nsm-weekly-progress", user.uid] as const) : null,
    () => fetchNsmWeeklyProgress(user!),
    PRIVATE_RESPONSE_CONFIG,
  );
}

/** 주 경계가 사용자 시간대에 달려 있어, 서버의 시간대가 바뀌면 이번 주 진척을 다시 받는다. */
export function invalidateNsmWeeklyProgress() {
  return appMutate((key) => Array.isArray(key) && key[0] === "nsm-weekly-progress");
}

/** 내 NSM 성장 리포트(역치 추이 + 누적). */
export function useNsmMyReport(user: User | null) {
  return useSWR(
    user ? (["nsm-my-report", user.uid] as const) : null,
    () => fetchNsmMyReport(user!),
    PRIVATE_RESPONSE_CONFIG,
  );
}

export function useNsmBlockReport(id: number, user: User) {
  return useSWR(
    ["nsm-block-report", user.uid, id] as const,
    () => fetchNsmBlockReport(id, user),
    { ...PRIVATE_RESPONSE_CONFIG, revalidateOnFocus: true },
  );
}
