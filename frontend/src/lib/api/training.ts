import type { User } from "firebase/auth";
import { currentAuthGeneration } from "@/lib/accessToken";
import { ApiError, isStaleAuthError } from "./apiError";
import { apiFetch, authGuard, publicPost } from "./client";
import type { NsmBlockReport, NsmMyReport, NsmSessionLogBody, NsmSharedReport, NsmWeeklyProgress, TrainingPlan } from "./types";

export const TRAINING_PLAN_TIMEOUT_MS = 12_000;

export class TrainingPlanTimeoutError extends Error {
  constructor() {
    super("training_plan_timeout");
    this.name = "TrainingPlanTimeoutError";
  }
}

const planRequests = new Map<string, Promise<TrainingPlan | null>>();

function isTrainingPlan(value: unknown): value is TrainingPlan {
  if (typeof value !== "object" || value === null) return false;
  const plan = value as Partial<TrainingPlan>;
  const { vdot, thresholdPaceSec, subTDays, sourceDistanceM, sourceTimeSec, weeklyBand,
    updatedAt, lastAssessmentAt } = plan;
  return typeof vdot === "number" && Number.isFinite(vdot) && vdot > 0 && vdot <= 100
    && typeof thresholdPaceSec === "number" && Number.isInteger(thresholdPaceSec)
    && thresholdPaceSec >= 150 && thresholdPaceSec <= 600
    && Array.isArray(subTDays)
    && subTDays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    && typeof sourceDistanceM === "number" && Number.isInteger(sourceDistanceM) && sourceDistanceM > 0
    && typeof sourceTimeSec === "number" && Number.isInteger(sourceTimeSec) && sourceTimeSec > 0
    && (weeklyBand == null || (Number.isInteger(weeklyBand) && weeklyBand >= 0 && weeklyBand <= 4))
    && (updatedAt === undefined || (typeof updatedAt === "string" && Number.isFinite(Date.parse(updatedAt))))
    && (lastAssessmentAt == null
      || (typeof lastAssessmentAt === "string" && Number.isFinite(Date.parse(lastAssessmentAt))));
}

async function requestTrainingPlan(user: User): Promise<TrainingPlan | null> {
  const checkAuth = authGuard(user);
  const controller = new AbortController();
  const timeout = new TrainingPlanTimeoutError();
  const deadline = Date.now() + TRAINING_PLAN_TIMEOUT_MS;
  const abortIfExpired = () => {
    if (Date.now() >= deadline) controller.abort();
  };
  const timer = setTimeout(() => controller.abort(), TRAINING_PLAN_TIMEOUT_MS);
  const expired = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(timeout), { once: true });
  });
  // A suspended tab may resume with pending network callbacks and a throttled timer.
  document.addEventListener("visibilitychange", abortIfExpired);
  window.addEventListener("pageshow", abortIfExpired);
  try {
    const value = await Promise.race([expired, apiFetch<unknown>("/api/training-plan", {
      user,
      signal: controller.signal,
      redirectOn401: false,
    })]);
    checkAuth();
    if (controller.signal.aborted || Date.now() >= deadline) throw timeout;
    if (value == null) return null;
    if (!isTrainingPlan(value)) throw new SyntaxError("training_plan_invalid_response");
    return value;
  } catch (error) {
    checkAuth();
    if (controller.signal.aborted || Date.now() >= deadline) throw timeout;
    if (error instanceof ApiError) throw new ApiError(error.status, `training_plan_http_${error.status}`);
    if (error instanceof SyntaxError) throw new SyntaxError("training_plan_invalid_response");
    if (isStaleAuthError(error)) throw error;
    if (typeof error === "object" && error !== null && "code" in error
      && (error.code === "auth/user-token-expired" || error.code === "auth/invalid-user-token"
        || error.code === "auth/user-disabled")) {
      throw new ApiError(401, "training_plan_session_expired");
    }
    throw new Error("training_plan_connection_failed");
  } finally {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", abortIfExpired);
    window.removeEventListener("pageshow", abortIfExpired);
  }
}

/** Coalesce coach and workout reads for the current authentication session. */
export function fetchTrainingPlan(user: User): Promise<TrainingPlan | null> {
  const key = `${currentAuthGeneration()}:${user.uid}`;
  const pending = planRequests.get(key);
  if (pending) return pending;
  const request = requestTrainingPlan(user).finally(() => planRequests.delete(key));
  planRequests.set(key, request);
  return request;
}

/** NSM 플랜 저장(upsert). */
export function saveTrainingPlan(body: TrainingPlan, user: User) {
  return apiFetch<TrainingPlan>("/api/training-plan", { method: "PUT", user, body });
}

/** NSM 플랜 취소(삭제). 정적 export 환경 대응으로 POST 사용. */
export function cancelTrainingPlan(user: User) {
  return apiFetch<void>("/api/training-plan/cancel", { method: "POST", user });
}

/** sub-T 세션 수행 기록 — 런 저장 성공 직후 1회. 같은 운동 기록이면 서버가 멱등 처리한다. */
export function logNsmSession(body: NsmSessionLogBody, user: User, signal?: AbortSignal) {
  return apiFetch<void>("/api/training-plan/sessions", { method: "POST", user, body, signal });
}

/** 이번 주 sub-T 진척. */
export function fetchNsmWeeklyProgress(user: User) {
  return apiFetch<NsmWeeklyProgress>("/api/training-plan/sessions/weekly", { user });
}

/** 내 성장 리포트(역치 추이 + 누적) — 인증 필요. */
export function fetchNsmMyReport(user: User) {
  return apiFetch<NsmMyReport>("/api/training-plan/report", { user });
}

export function fetchNsmBlockReport(id: number, user: User) {
  return apiFetch<NsmBlockReport>(`/api/training-plan/report/block?id=${id}`, { user });
}

export function issueNsmReportShare(id: number, user: User, body: NsmSharedReport) {
  return apiFetch<{ token: string }>(`/api/training-plan/report/share?id=${id}`, { user, method: "POST", body });
}

export function revokeNsmReportShare(id: number, user: User) {
  return apiFetch<void>(`/api/training-plan/report/revoke?id=${id}`, { user, method: "POST" });
}

export function fetchNsmReportShare(token: string) {
  return publicPost<NsmSharedReport>("/api/training-plan/report/shared", { token });
}
