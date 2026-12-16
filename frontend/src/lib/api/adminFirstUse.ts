import type { User } from "firebase/auth";
import { apiFetch } from "./client";

export type FirstUseRate = { observed: number; eligible: number; waiting: number; uncovered: number };
export type FirstUseTiming = {
  within20Seconds: number;
  within2Minutes: number;
  within10Minutes: number;
  over10Minutes: number;
};
export type FirstUsePeriod = {
  days: 1 | 7 | 30;
  from: string;
  signups: number;
  clientWindowSignups: number;
  clientObservedSignups: number;
  stages: Record<string, number>;
  lastObserved: Record<string, number>;
  buttons: Record<string, { selections: number; members: number }>;
  screenToButton: FirstUseTiming;
  signupToButton: FirstUseTiming;
  signupToAction: FirstUseTiming;
  nextDayVisit: FirstUseRate;
  secondGpsInWeek: FirstUseRate;
  zeroRetry24h: FirstUseRate;
  zeroToValid24h: FirstUseRate;
};
type FirstUseReport = {
  asOf: string;
  clientCollectionFrom: string | null;
  visitFirstObservedAt: string | null;
  periods: FirstUsePeriod[];
};

export async function getAdminFirstUse(user: User) {
  const data = await apiFetch<FirstUseReport>("/api/admin/first-use", { user, redirectOn401: false });
  if (!Array.isArray(data?.periods)) throw new Error("Invalid first-use report");
  return data;
}
