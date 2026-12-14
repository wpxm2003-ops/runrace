import { buildReplay, exploredCells, type ReplayTrack } from "./workoutInsights";
import type { LatLng } from "./workoutSessionModels";

const PREFIX = "runrace_route_insights_v1:";
const OWNER = PREFIX + "owner";
const CHANGE = "runrace-route-insights";
export const INSIGHTS_LIMIT = 100;

export type SavedInsight = {
  id: number;
  startedAt: string;
  day: string;
  observedAt: number;
  cells: string[];
  replay: ReplayTrack;
};

const EMPTY: SavedInsight[] = [];
let cached: { owner: string; records: SavedInsight[] } | undefined;

function notify() {
  cached = undefined;
  window.dispatchEvent(new Event(CHANGE));
}

function prefix(owner: string) {
  return PREFIX + owner + ":";
}

function keys(base: string) {
  return Object.keys(localStorage).filter((key) => key.startsWith(base) && key !== OWNER);
}

export function setWorkoutInsightsOwner(uid: string | null, expectedUid?: string) {
  try {
    const current = localStorage.getItem(OWNER);
    if (expectedUid && !current?.startsWith(encodeURIComponent(expectedUid) + ":")) return;
    if (uid && current?.startsWith(encodeURIComponent(uid) + ":")) return;
    // Remove every previous namespace, including any left behind by interrupted cleanup.
    localStorage.removeItem(OWNER);
    for (const key of keys(PREFIX)) localStorage.removeItem(key);
    if (uid) localStorage.setItem(OWNER, encodeURIComponent(uid) + ":" + Date.now() + "-" + Math.random());
    notify();
  } catch {
    // Restricted or full local storage must never block sign-in, logout, or workout saves.
  }
}

export function workoutInsightsOwner(uid: string) {
  try {
    const owner = localStorage.getItem(OWNER);
    return owner?.startsWith(encodeURIComponent(uid) + ":") ? owner : null;
  } catch {
    return null;
  }
}

function readRecords(owner: string) {
  const base = prefix(owner);
  return keys(base).flatMap((key) => {
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? "null");
      return value && Number.isInteger(value.id) && Array.isArray(value.cells) && Array.isArray(value.replay)
        && typeof value.startedAt === "string" && typeof value.day === "string" ? [value as SavedInsight] : [];
    } catch {
      return [];
    }
  }).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || b.id - a.id);
}

export function getWorkoutInsights(uid: string) {
  const owner = workoutInsightsOwner(uid);
  if (!owner) return EMPTY;
  try {
    if (cached?.owner !== owner) cached = { owner, records: readRecords(owner).slice(0, INSIGHTS_LIMIT) };
    return cached.records;
  } catch {
    return EMPTY;
  }
}

export function subscribeWorkoutInsights(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key == null || event.key.startsWith(PREFIX)) {
      cached = undefined;
      listener();
    }
  };
  window.addEventListener(CHANGE, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    cached = undefined;
    window.removeEventListener(CHANGE, listener);
    window.removeEventListener("storage", onStorage);
  };
}

type InsightSource = { id: number; startedAt: string; startedAtLocal?: string; path: LatLng[] };

export function rememberWorkoutInsights(owner: string | null, workout: InsightSource) {
  if (!owner || !Number.isFinite(Date.parse(workout.startedAt))) return;
  try {
    if (localStorage.getItem(OWNER) !== owner) return;
    const base = prefix(owner);
    const key = base + workout.id;
    if (localStorage.getItem(key)) return;
    if (Number(localStorage.getItem(base + "deleted:" + workout.id)) > Date.now()) return;
    const cells = exploredCells(workout.path);
    const replay = buildReplay(workout.path, 640);
    if (!cells.length && !replay.length) return;
    const records = readRecords(owner);
    const record: SavedInsight = {
      id: workout.id,
      startedAt: workout.startedAt,
      day: (workout.startedAtLocal ?? workout.startedAt).slice(0, 10),
      observedAt: Date.now(),
      cells,
      replay,
    };
    const retained = [...records, record]
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || b.id - a.id)
      .slice(0, INSIGHTS_LIMIT);
    if (!retained.includes(record)) return;
    const ids = new Set(retained.map(({ id }) => id));
    for (const item of records) if (!ids.has(item.id)) localStorage.removeItem(base + item.id);
    localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // Feature operates on the current detail even when device storage is unavailable.
  } finally {
    notify();
  }
}

export function forgetWorkoutInsights(owner: string | null, ids: readonly number[]) {
  if (!owner || ids.length === 0) return;
  try {
    if (localStorage.getItem(OWNER) !== owner) return;
    const base = prefix(owner);
    const now = Date.now();
    for (const key of keys(base + "deleted:")) {
      if (Number(localStorage.getItem(key)) <= now) localStorage.removeItem(key);
    }
    for (const id of ids) {
      localStorage.removeItem(base + id);
      // A detail request already in flight in this or another tab must not recreate a deletion.
      localStorage.setItem(base + "deleted:" + id, String(now + 60_000));
    }
  } catch {
    // Cleanup is opportunistic only when the browser blocks storage.
  } finally {
    notify();
  }
}

export function reconcileWorkoutInsightsYear(owner: string | null, year: number, ids: number[], fetchedAt: number) {
  if (!owner) return;
  try {
    if (localStorage.getItem(OWNER) !== owner) return;
    const known = new Set(ids);
    // Year lists use the stored local start date, with UTC fallback for older records.
    const missing = readRecords(owner)
      .filter((row) => row.observedAt < fetchedAt && Number(row.day.slice(0, 4)) === year && !known.has(row.id))
      .map(({ id }) => id);
    forgetWorkoutInsights(owner, missing);
  } catch {
    // The server response remains usable if storage is restricted.
  }
}

export function summarizeExploration(records: SavedInsight[]) {
  const visits = new Map<string, number>();
  const workouts = records.filter(({ cells }) => cells.length > 0);
  const latestNew = new Set(workouts[0]?.cells ?? []);
  for (const [index, { cells }] of workouts.entries()) {
    for (const cell of cells) {
      visits.set(cell, (visits.get(cell) ?? 0) + 1);
      if (index > 0) latestNew.delete(cell);
    }
  }
  return { visits, workouts, latestNew };
}
