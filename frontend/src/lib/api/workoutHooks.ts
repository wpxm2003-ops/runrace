import type { User } from "firebase/auth";
import useSWR from "swr";
import { appMutate } from "@/lib/swrMutate";
import { PRIVATE_RESPONSE_CONFIG } from "./hookConfig";
import type { WorkoutDetail } from "./types";
import {
  fetchPersonalBests,
  fetchWorkout,
  fetchWorkoutComparison,
  fetchWorkoutShare,
  fetchWorkoutSummary,
  fetchWorkoutsByDateRange,
  fetchWorkoutsByYear,
} from "./workouts";

/** 내 PB 목록 — NSM 페이스 자동 입력 등. */
export function usePersonalBests(user: User | null) {
  return useSWR(
    user ? (["personal-bests", user.uid] as const) : null,
    () => fetchPersonalBests(user!),
    PRIVATE_RESPONSE_CONFIG,
  );
}

/** 내정보 — 전체 요약. */
export function useWorkoutSummary(user: User | null) {
  return useSWR(
    user ? (["workouts", "summary", user.uid] as const) : null,
    () => fetchWorkoutSummary(user!),
    PRIVATE_RESPONSE_CONFIG,
  );
}

/** 기록 달력 — 해당 연도 목록. */
export function useWorkoutListByYear(user: User | null, year: number) {
  return useSWR(
    user ? (["workouts", user.uid, year] as const) : null,
    () => fetchWorkoutsByYear(user!, year),
    PRIVATE_RESPONSE_CONFIG,
  );
}

/** Stored device-local workout date range, including from and excluding to. */
export function useWorkoutListByDateRange(user: User | null, from: string | null, to: string | null) {
  return useSWR(
    user && from && to ? (["workouts", "range", user.uid, from, to] as const) : null,
    () => fetchWorkoutsByDateRange(user!, from!, to!),
    PRIVATE_RESPONSE_CONFIG,
  );
}

export function useWorkoutDetail(workoutId: number | null, user: User | null) {
  return useSWR(
    user && workoutId != null ? (["workout", workoutId, user.uid] as const) : null,
    () => fetchWorkout(workoutId!, user!),
    // 개인 운동 상세(가져온 기록 포함) — 키(계정·기록)가 바뀌면 이전 값을 들고 있지 않는다.
    // 다른 탭에서 계정이 바뀐 뒤 새 계정의 404 아래에 이전 계정 기록이 남던 문제.
    PRIVATE_RESPONSE_CONFIG,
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
    PRIVATE_RESPONSE_CONFIG,
  );
}

/**
 * 공개 공유 페이지용 운동 데이터 — 항상 익명 조회(fetchWorkoutShare). 보는 사람과 무관한 응답이라
 * 키에 uid가 없다. 가져온(IMPORTED) 기록은 서버가 익명에게 404로 주므로 여기 나오지 않는다.
 * localStorage 지속 캐시에는 남기지 않는다(swrCacheProvider — 예전 버전이 저장한 값 정리).
 */
export function useWorkoutShare(id: number | null) {
  return useSWR(
    id != null ? (["workout-share", id] as const) : null,
    () => fetchWorkoutShare(id!),
    PRIVATE_RESPONSE_CONFIG,
  );
}
