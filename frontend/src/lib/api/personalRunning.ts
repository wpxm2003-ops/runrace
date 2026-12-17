import type { User } from "firebase/auth";
import useSWR from "swr";
import { apiFetch } from "./client";
import { PRIVATE_RESPONSE_CONFIG } from "./hookConfig";
import type { WeeklyGoalStatus } from "./types";

export type RunBadge = "FIRST_RUN" | "TWO_IN_SEVEN" | "THREE_RUNS" | "TEN_KILOMETERS" | "TWO_GOAL_WEEKS";

type RunPeriod = {
  from: string;
  to: string;
  days: number;
  distanceM: number;
  paceSecPerKm: number | null;
};

export type PersonalRunning = {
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
  weeklyGoal?: WeeklyGoalStatus | null;
  dailyMission?: {
    today: DailyMissionDay;
    tomorrowGoalM: number;
    week: DailyMissionDay[];
    nextDayAt: string;
  } | null;
};

type DailyMissionDay = { date: string; distanceM: number; goalM: number; complete: boolean };

const endpoint = "/api/personal-running";

export function usePersonalRunning(user: User | null, view?: "HOME" | "RECORDS" | "WORKOUT") {
  return useSWR(
    user ? ["personal-running", user.uid, ...(view ? [view] : [])] : null,
    () => apiFetch<PersonalRunning>(view ? `${endpoint}?view=${view}` : endpoint,
      { user: user!, redirectOn401: false }),
    { ...PRIVATE_RESPONSE_CONFIG, revalidateOnFocus: true },
  );
}

export function claimRunBadges(user: User, workoutId: number, signal: AbortSignal) {
  return apiFetch<RunBadge[]>(`${endpoint}/badges/${workoutId}?receipt=true`, {
    method: "POST", user, signal, redirectOn401: false,
  });
}

export function acknowledgeRunBadges(user: User, workoutId: number, signal: AbortSignal) {
  return apiFetch<void>(`${endpoint}/badges/${workoutId}/acknowledge`, {
    method: "POST", user, signal, redirectOn401: false,
  });
}

export function newBadgesForDisplay(uid: string, earned: RunBadge[]): RunBadge[] {
  if (!earned.length) return [];
  try {
    const key = `runrace.runBadges.${uid}`;
    const seen = new Set<RunBadge>(JSON.parse(localStorage.getItem(key) ?? "[]"));
    localStorage.setItem(key, JSON.stringify([...new Set([...seen, ...earned])]));
    return earned.filter((badge) => !seen.has(badge));
  } catch {
    return earned;
  }
}
