// @vitest-environment jsdom

import { beforeEach, expect, it } from "vitest";
import {
  forgetWorkoutInsights, getWorkoutInsights, reconcileWorkoutInsightsYear, rememberWorkoutInsights,
  setWorkoutInsightsOwner, summarizeExploration, workoutInsightsOwner,
} from "@/lib/workoutInsightsStore";

const path = Array.from({ length: 65 }, (_, i) => ({
  lat: 0.12555 + i * 0.00017, lng: -137.22255, t: i * 5000,
}));

const record = (id: number, day = "2026-10-27") => ({
  id, startedAt: day + "T12:00:00Z", startedAtLocal: day + "T17:30:00", path,
});

beforeEach(() => {
  localStorage.clear();
  setWorkoutInsightsOwner("runner");
});

it("deduplicates replay and explored cells by ID and handles deletion/reconciliation", () => {
  const owner = workoutInsightsOwner("runner");
  rememberWorkoutInsights(owner, record(1));
  rememberWorkoutInsights(owner, record(1));
  expect(getWorkoutInsights("runner")).toHaveLength(1);
  expect(summarizeExploration(getWorkoutInsights("runner")).latestNew.size).toBeGreaterThan(5);
  rememberWorkoutInsights(owner, record(2));
  expect(new Set(summarizeExploration(getWorkoutInsights("runner")).visits.values())).toEqual(new Set([2]));
  expect(summarizeExploration(getWorkoutInsights("runner")).latestNew.size).toBe(0);
  forgetWorkoutInsights(owner, [2]);
  rememberWorkoutInsights(owner, record(2));
  expect(getWorkoutInsights("runner").map(({ id }) => id)).toEqual([1]);
  reconcileWorkoutInsightsYear(owner, 2026, [], Date.now() + 1);
  expect(getWorkoutInsights("runner")).toHaveLength(0);
});

it("clears on logout/account switch/withdrawal and fences late writes from an older sign-in", () => {
  const original = workoutInsightsOwner("runner");
  rememberWorkoutInsights(original, record(1));
  expect(getWorkoutInsights("other")).toHaveLength(0);
  setWorkoutInsightsOwner("other");
  expect(getWorkoutInsights("runner")).toHaveLength(0);
  setWorkoutInsightsOwner("runner");
  rememberWorkoutInsights(original, record(2));
  expect(getWorkoutInsights("runner")).toHaveLength(0);
  rememberWorkoutInsights(workoutInsightsOwner("runner"), record(3));
  setWorkoutInsightsOwner(null, "other");
  expect(getWorkoutInsights("runner")).toHaveLength(1);
  setWorkoutInsightsOwner(null, "runner");
  expect(Object.keys(localStorage)).toEqual([]);
});
