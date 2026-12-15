import type { User } from "firebase/auth";
import { clearBannerRowsCache } from "@/lib/healthConnectBannerCache";
import { anonymousFetch, apiFetch, uploadMultipart } from "./client";
import { invalidateSavedWorkouts } from "./workoutCache";
import { ApiError } from "./apiError";
import { currentAuthGeneration, isAuthStale } from "@/lib/accessToken";
import {
  forgetWorkoutInsights, reconcileWorkoutInsightsYear, rememberWorkoutInsights, workoutInsightsOwner,
} from "@/lib/workoutInsightsStore";
import type {
  CreateWorkoutResponse,
  IndoorRunCreateBody,
  PersonalBestRow,
  WorkoutComparison,
  WorkoutCreateBody,
  WorkoutDetail,
  WorkoutImportItem,
  WorkoutImportResponse,
  WorkoutListItem,
  WorkoutShare,
  WorkoutSummary,
} from "./types";

/** 내정보 — 전체 운동 기록 요약. */
export function fetchWorkoutSummary(user: User) {
  return apiFetch<WorkoutSummary>("/api/workouts/summary", { user });
}

export type WorkoutExploration = {
  workout: { id: number; startedAtLocal: string; distanceMeters: number; newMeters: number } | null;
  totalMeters: number;
  priorLineCount: number;
  network: string[];
  previous: string[];
  discovered: string[];
  routeStatus?: "PARTIAL" | "EXCLUDED" | null;
};

export const WORKOUT_ROUTES_CHANGED = "runrace-workout-routes-changed";
let routeChanges: BroadcastChannel | undefined;

export function workoutRouteChannel() {
  if (typeof window === "undefined" || typeof window.BroadcastChannel === "undefined") return undefined;
  try {
    return routeChanges ??= new window.BroadcastChannel(WORKOUT_ROUTES_CHANGED);
  } catch {
    return undefined;
  }
}

export function fetchWorkoutExploration(user: User, signal: AbortSignal, workoutId?: number, summary = false) {
  const params = new URLSearchParams({ summary: String(summary) });
  if (workoutId != null) params.set("workoutId", String(workoutId));
  return apiFetch<WorkoutExploration>(`/api/workouts/exploration/streets?${params}`, { user, signal, redirectOn401: false });
}

/** 내 개인 기록(PB) 목록 — NSM 페이스 자동 입력용. */
export function fetchPersonalBests(user: User) {
  return apiFetch<PersonalBestRow[]>("/api/workouts/personal-bests", { user });
}

/** 기록 탭 달력 — 연도별 운동 목록. */
export async function fetchWorkoutsByYear(user: User, year: number) {
  const owner = workoutInsightsOwner(user.uid);
  const startedAt = Date.now();
  const rows = await apiFetch<WorkoutListItem[]>(`/api/workouts?year=${year}`, { user });
  reconcileWorkoutInsightsYear(owner, year, rows.map(({ id }) => id), startedAt);
  return rows;
}

export function fetchWorkoutsByDateRange(user: User, from: string, to: string) {
  const params = new URLSearchParams({ from, to });
  return apiFetch<WorkoutListItem[]>(`/api/workouts/range?${params}`, { user });
}

export async function fetchWorkout(id: number, user: User) {
  const owner = workoutInsightsOwner(user.uid);
  try {
    const detail = await apiFetch<WorkoutDetail>(`/api/workouts/${id}`, { user });
    if (detail.workoutType === "GPS") rememberWorkoutInsights(owner, detail);
    return detail;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) forgetWorkoutInsights(owner, [id]);
    throw error;
  }
}

/**
 * 내 운동 기록을 더하거나 지우는 요청 — 끝나면(실패 포함) Health Connect 배너 목록 캐시를 비운다.
 * 배너의 "새 기록·이미 있음·충돌" 분류가 서버의 내 기록에 달려 있어서다. 실패해도 비우는 건
 * 서버는 저장했는데 응답만 끊긴 경우가 있어서다.
 */
async function changingWorkouts<T>(
  request: Promise<T>,
  uid: string,
  removedOnSuccess: (result: T) => readonly number[] | null = () => [],
  affectsExploration = true,
): Promise<T> {
  const owner = workoutInsightsOwner(uid);
  const generation = currentAuthGeneration();
  try {
    const result = await request;
    const removed = removedOnSuccess(result);
    if (removed) {
      forgetWorkoutInsights(owner, removed);
      invalidateSavedWorkouts(uid, removed);
    }
    return result;
  } finally {
    clearBannerRowsCache();
    // A lost response can follow a successful commit. Ask any open exploration card to reread.
    if (affectsExploration && !isAuthStale(generation)) {
      window.dispatchEvent(new CustomEvent(WORKOUT_ROUTES_CHANGED, { detail: uid }));
      workoutRouteChannel()?.postMessage(uid);
    }
  }
}

export function createWorkout(body: WorkoutCreateBody, user: User, signal?: AbortSignal) {
  const owner = workoutInsightsOwner(user.uid);
  return changingWorkouts(
    apiFetch<CreateWorkoutResponse>("/api/workouts", { method: "POST", user, body, signal }).then((result) => {
      rememberWorkoutInsights(owner, { ...body, id: result.id });
      return result;
    }),
    user.uid,
  );
}

/** GPS 운동 시작 버튼을 누른 시점을 활동 이력에 기록한다. */
export function recordWorkoutStart(user: User) {
  return apiFetch<void>("/api/workouts/start", { method: "POST", user });
}

/** 정적 export 환경에서 DELETE가 막히는 경우가 있어 POST .../delete 를 사용한다. */
export function deleteWorkout(id: number, user: User) {
  return changingWorkouts(apiFetch<void>(`/api/workouts/${id}/delete`, { method: "POST", user }), user.uid, () => [id]);
}

/** 실내러닝 등록. GPS와 마찬가지로 성과를 함께 돌려준다(PB는 GPS 전용이라 항상 null). */
export function createIndoorRun(body: IndoorRunCreateBody, user: User) {
  return changingWorkouts(
    apiFetch<CreateWorkoutResponse>("/api/workouts/indoor", { method: "POST", user, body }),
    user.uid, undefined, false,
  );
}

/** Health Connect 가져오기 미리보기 — 저장하지 않고 항목별 분류만 받는다. */
export function previewWorkoutImport(items: WorkoutImportItem[], user: User, includeMissingRoutes = false) {
  return apiFetch<WorkoutImportResponse>("/api/workouts/import/preview", {
    method: "POST",
    user,
    body: { items, ...(includeMissingRoutes ? { includeMissingRoutes } : {}) },
  });
}

/** Health Connect 가져오기(배치·멱등). 한 번에 최대 100건. */
export function importWorkouts(items: WorkoutImportItem[], user: User) {
  return changingWorkouts(
    apiFetch<WorkoutImportResponse>("/api/workouts/import", {
      method: "POST",
      user,
      body: { items },
    }),
    user.uid,
    ({ imported, skipped }) => {
      // A duplicate can be a retry of a committed import whose response was lost.
      const saved = [...imported, ...skipped.filter((row) => row.reason === "DUPLICATE_EXTERNAL")];
      if (saved.length === 0) return null;
      const removed = new Set<number>();
      for (const item of items) {
        if (saved.some((row) => row.externalApp === item.externalApp && row.externalId === item.externalId)) {
          for (const id of item.replaceWorkoutIds ?? []) removed.add(id);
        }
      }
      return [...removed];
    },
  );
}

/** 실내러닝 승인/거부 투표. */
export function voteIndoorRun(workoutId: number, approved: boolean, user: User) {
  return apiFetch<void>(`/api/workouts/${workoutId}/vote`, { method: "POST", user, body: { approved } });
}

/** 운동 메모 수정. 빈 문자열 전달 시 삭제. */
export function updateWorkoutMemo(id: number, memo: string, user: User) {
  return apiFetch<void>(`/api/workouts/${id}/memo`, { method: "PATCH", user, body: { memo } });
}

/** 운동 사진(imageUrl) 설정·교체·삭제. imageUrl이 null이면 삭제. */
export function updateWorkoutImage(id: number, imageUrl: string | null, user: User) {
  return apiFetch<void>(`/api/workouts/${id}/image`, { method: "PATCH", user, body: { imageUrl } });
}

/** 동일 유형 최근 N개 평균과의 비교 데이터. */
export function fetchWorkoutComparison(id: number, user: User) {
  return apiFetch<WorkoutComparison>(`/api/workouts/${id}/comparison`, { user });
}

/**
 * 공개 공유 페이지용 운동 데이터 — 항상 익명으로 받는다. 서버는 익명에게 가져온(IMPORTED) 기록을
 * 404로 주므로 공유 화면에는 가져온 기록이 나오지 않는다(앱도 가져온 기록의 공유 버튼을 숨긴다).
 */
export function fetchWorkoutShare(id: number) {
  return anonymousFetch<WorkoutShare>(`/api/workouts/${id}/share`);
}

/** 이미지 업로드 — multipart/form-data. URL 반환. */
export function uploadImage(
  file: File,
  user: User,
  opts?: { precompressed?: boolean },
): Promise<string> {
  return uploadMultipart("/api/uploads/image", file, user, "url", opts);
}
