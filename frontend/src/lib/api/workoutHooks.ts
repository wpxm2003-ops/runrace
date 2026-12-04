import type { User } from "firebase/auth";
import useSWR, { unstable_serialize } from "swr";
import { isStoredAccessTokenExpired } from "@/lib/accessToken";
import { appMutate } from "@/lib/swrMutate";
import { BASE_CONFIG, COLD_CONFIG, PRIVATE_RESPONSE_CONFIG, cacheUid } from "./hookConfig";
import { useServerConfirmed } from "./serverConfirmed";
import type { WorkoutDetail } from "./types";
import {
  fetchPersonalBests,
  fetchWorkout,
  fetchWorkoutComparison,
  fetchWorkoutShare,
  fetchWorkoutSummary,
  fetchWorkoutsByYear,
} from "./workouts";

/** 내 PB 목록 — NSM 페이스 자동 입력 등. */
export function usePersonalBests(user: User | null) {
  return useSWR(
    user ? (["personal-bests", user.uid] as const) : null,
    () => fetchPersonalBests(user!),
    BASE_CONFIG,
  );
}

/** 내정보 — 전체 요약. */
export function useWorkoutSummary(user: User | null) {
  return useSWR(
    user ? (["workouts", "summary", user.uid] as const) : null,
    () => fetchWorkoutSummary(user!),
    BASE_CONFIG,
  );
}

/** 기록 달력 — 해당 연도 목록. */
export function useWorkoutListByYear(user: User | null, year: number) {
  return useSWR(
    user ? (["workouts", user.uid, year] as const) : null,
    () => fetchWorkoutsByYear(user!, year),
    BASE_CONFIG,
  );
}

export function invalidateWorkoutLists(userId: string, year?: number) {
  void appMutate(["workouts", "summary", userId]);
  if (year != null) void appMutate(["workouts", userId, year]);
}

export function useWorkoutDetail(workoutId: number | null, user: User | null) {
  return useSWR(
    user && workoutId != null ? (["workout", workoutId, user.uid] as const) : null,
    () => fetchWorkout(workoutId!, user!),
    BASE_CONFIG,
  );
}

export function invalidateWorkoutDetail(workoutId: number, userId: string) {
  void appMutate(["workout", workoutId, userId]);
}

export function patchWorkoutDetailImage(
  workoutId: number,
  userId: string,
  imageUrl: string | null,
) {
  void appMutate(
    ["workout", workoutId, userId],
    (cur?: WorkoutDetail) => (cur ? { ...cur, imageUrl } : cur),
    { revalidate: false },
  );
}

export function useWorkoutComparison(workoutId: number | null, user: User | null) {
  return useSWR(
    user && workoutId != null ? (["workout-comparison", workoutId, user.uid] as const) : null,
    () => fetchWorkoutComparison(workoutId!, user!),
    COLD_CONFIG,
  );
}

/**
 * 공개 공유 페이지용 운동 데이터.
 *
 * 가져온(IMPORTED) 기록은 서버가 소유자에게만 준다. 그래서
 * - 캐시 키를 보내는 인증(저장 JWT의 UID, 없으면 "anon")으로 나누고,
 * - localStorage에 남기지 않으며(swrCacheProvider), 계정이 바뀔 때 이전 값을 들고 있지 않고,
 * - 이번 마운트에서 서버가 다시 확인해 주기 전에는 IMPORTED를 돌려주지 않는다.
 * 저장 JWT가 만료됐고 로그인 확인 중이면 기다린다 — 만료 토큰은 서버에서 익명이 돼 404가 난다.
 */
export function useWorkoutShare(id: number | null, user: User | null, authLoading: boolean) {
  const waitForAuth = authLoading && isStoredAccessTokenExpired();
  const key = id != null && !waitForAuth ? (["workout-share", id, cacheUid(user, "anon")] as const) : null;
  const swr = useSWR(key, () => fetchWorkoutShare(id!, user), PRIVATE_RESPONSE_CONFIG);
  const confirmed = useServerConfirmed(key ? unstable_serialize(key) : null, swr.isValidating, swr.error != null);
  const data = swr.data?.workoutType === "IMPORTED" && !confirmed ? undefined : swr.data;
  return { data, error: swr.error, isLoading: swr.isLoading || (swr.data !== undefined && data === undefined) };
}
