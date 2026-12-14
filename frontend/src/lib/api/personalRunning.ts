import type { User } from "firebase/auth";
import useSWR from "swr";
import { apiFetch } from "./client";
import { PRIVATE_RESPONSE_CONFIG } from "./hookConfig";

export type RunBadge = "FIRST_RUN" | "TWO_IN_SEVEN" | "THREE_RUNS" | "TEN_KILOMETERS" | "TWO_GOAL_WEEKS";

type RunPeriod = {
  from: string;
  to: string;
  days: number;
  distanceM: number;
  paceSecPerKm: number | null;
};

export type RunPlan = {
  revision: string;
  scheduledAt: string;
  date: string;
  time: string;
  timeZone: string;
  reminderRequested: boolean;
  status: "PLANNED" | "COMPLETE" | "PAST";
};

export type PersonalRunning = {
  challenge: { phase: "FIRST_RUN" | "IN_PROGRESS" | "EXPIRED" | "COMPLETE"; deadline: string | null; progress: number };
  badges: RunBadge[];
  runs: number;
  distanceM: number;
  ghostId: number | null;
  growth: {
    current: RunPeriod;
    previous: RunPeriod;
    compare: boolean;
    nextDays: number;
    nextDistanceM: number;
  };
  plan: RunPlan | null;
  planRevision: string | null;
  pushAvailable: boolean;
};

const endpoint = "/api/personal-running";

export function usePersonalRunning(user: User | null) {
  return useSWR(
    user ? ["personal-running", user.uid] : null,
    () => apiFetch<PersonalRunning>(endpoint, { user: user!, redirectOn401: false }),
    { ...PRIVATE_RESPONSE_CONFIG, revalidateOnFocus: true },
  );
}

export function claimRunBadges(user: User, workoutId: number, signal: AbortSignal) {
  return apiFetch<RunBadge[]>(`${endpoint}/badges/${workoutId}`, {
    method: "POST", user, signal, redirectOn401: false,
  });
}

export function restartRunChallenge(user: User) {
  return apiFetch<PersonalRunning>(`${endpoint}/restart`, { method: "POST", user });
}

export function saveRunPlan(user: User, body: {
  revision: string;
  previousRevision: string | null;
  date: string;
  time: string;
  offset: string;
  timeZone: string;
  reminderRequested: boolean;
}) {
  return apiFetch<PersonalRunning>(`${endpoint}/plan`, { method: "PUT", user, body });
}

export function cancelRunPlan(user: User, revision: string) {
  return apiFetch<PersonalRunning>(`${endpoint}/plan/${revision}/cancel`, { method: "POST", user });
}
