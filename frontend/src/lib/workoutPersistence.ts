import type { IdleAnchor, LatLng } from "./workoutTrack";
import { localJson, sessionJson, type JsonStore } from "./safeStorage";
import { getStoredAuthUid } from "./accessToken";
import { hasPendingWorkoutSave } from "./workoutPendingSave";
import type { NsmWorkout } from "./nsmSessionProgress";

export type PersistedWorkout = {
  /** 운동 시작 시점의 Firebase UID. 다른 계정으로는 복원·저장할 수 없다. */
  ownerUid: string;
  /**
   * 시작 시 한 번 만든 런 식별자. 라이브 핑과 최종 저장이 같은 런임을 서버가 확인한다.
   * 이 필드가 생기기 전 저장본은 복원 시 새 식별자를 발급하므로 optional이다.
   */
  clientWorkoutId?: string;
  nsmWorkout?: NsmWorkout;
  status: "running" | "paused";
  path: LatLng[];
  /**
   * 라이브 누적 거리(안티치트로 가산이 차단된 구간 제외).
   * 경로에서 재계산하면 차단 구간·추적 끊김이 직선으로 합산돼 부풀므로 값 자체를 저장한다.
   * 구버전 스냅샷엔 없을 수 있다.
   */
  distanceM?: number;
  runStartedAt: number;    // Date.now() when running began
  pausedAccumMs: number;   // total accumulated pause time in ms
  pauseStartedAt: number | null; // timestamp when current pause began
  /** 방치 자동 일시정지 판정 앵커. 구버전 스냅샷에는 없을 수 있다. */
  idleAnchor?: IdleAnchor;
  /** (구버전 스냅샷 전용) 마지막으로 실제 이동이 확인된 시각 — 앵커 복원 폴백에만 쓴다. */
  lastMovementAt?: number;
  /** 현재 일시정지가 방치 감지로 자동 전환된 것인지(배너·종료 시각 보정용). */
  autoPaused?: boolean;
  savedAt: number;         // Date.now() when this snapshot was written
};

/** Active workout snapshots expire independently after 24 hours without a write. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SNAPSHOT_KEY = "runrace_workout";
const GHOST_KEY = "runrace_workout_ghost";
const CLOSED_PREFIX = "runrace_workout_closed:";
const legacyLocal = localJson<PersistedWorkout>(SNAPSHOT_KEY);
const legacySession = sessionJson<PersistedWorkout>(SNAPSHOT_KEY);
type IdentifiedWorkout = PersistedWorkout & { clientWorkoutId: string };

function ownerPrefix(ownerUid: string) {
  return `${SNAPSHOT_KEY}:${encodeURIComponent(ownerUid)}:`;
}

function workoutKey(ownerUid: string, id: string) {
  return ownerPrefix(ownerUid) + encodeURIComponent(id);
}

function preference(ownerUid: string) {
  // A null ID remembers that this tab finished its workout and must not pick another tab's.
  return sessionJson<{ id: string | null }>(`${SNAPSHOT_KEY}_preferred:${encodeURIComponent(ownerUid)}`);
}

function storageKeys(area: "localStorage" | "sessionStorage", prefix: string) {
  try {
    const storage = window[area];
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    return keys;
  } catch {
    return [];
  }
}

function allKeys(prefix: string) {
  return new Set([...storageKeys("localStorage", prefix), ...storageKeys("sessionStorage", prefix)]);
}

function closedKey(ownerUid: string, id: string) {
  return `${CLOSED_PREFIX}${encodeURIComponent(ownerUid)}:${encodeURIComponent(id)}`;
}

function isClosed(key: string) {
  const savedAt = Math.max(localJson<number>(key).get() ?? 0, sessionJson<number>(key).get() ?? 0);
  return savedAt > 0 && Date.now() - savedAt <= MAX_AGE_MS;
}

function readRecord(store: JsonStore<IdentifiedWorkout>, key: string): IdentifiedWorkout | null {
  const record = store.get();
  return record?.ownerUid && record.clientWorkoutId && Array.isArray(record.path)
    && key === workoutKey(record.ownerUid, record.clientWorkoutId) ? record : null;
}

function newest(record: IdentifiedWorkout, other: IdentifiedWorkout | null | undefined) {
  return other && other.savedAt > record.savedAt ? other : record;
}

function readWorkout(key: string): IdentifiedWorkout | null {
  const local = readRecord(localJson(key), key);
  const fallback = readRecord(sessionJson(key), key);
  return fallback ? newest(fallback, local) : local;
}

function identified(workout: PersistedWorkout): IdentifiedWorkout {
  if (workout.clientWorkoutId) return { ...workout, clientWorkoutId: workout.clientWorkoutId };
  // The old singleton identified a run by its start time. Use a stable UUID so competing
  // migrations of that same draft cannot create duplicate active workouts.
  const stamp = workout.runStartedAt.toString(16).slice(-12).padStart(12, "0");
  return { ...workout, clientWorkoutId: `00000000-0000-8000-8000-${stamp}`, nsmWorkout: undefined };
}

function isExpired(record: PersistedWorkout) {
  return !Number.isFinite(record.savedAt) || Date.now() - record.savedAt > MAX_AGE_MS;
}

function legacyWorkout(store: typeof legacyLocal) {
  const record = store.get();
  if (!record) return null;
  if (isExpired(record)) {
    store.remove();
    return null;
  }
  return record.ownerUid && Number.isSafeInteger(record.runStartedAt)
    && record.runStartedAt >= 0 && Array.isArray(record.path) ? identified(record) : null;
}

function migrateLegacy(store: typeof legacyLocal, record: IdentifiedWorkout) {
  const key = workoutKey(record.ownerUid, record.clientWorkoutId);
  const storeInLocal = localJson<IdentifiedWorkout>(key);
  const existing = readRecord(storeInLocal, key);
  if (existing && existing.savedAt >= record.savedAt) {
    store.remove();
    return existing;
  }
  // A blocked write leaves the old same-owner checkpoint available for another attempt.
  if (storeInLocal.set(record)) store.remove();
  return record;
}

function parkPreference(ownerUid: string, id: string) {
  const store = preference(ownerUid);
  if (store.get()?.id === id) store.set({ id: null });
}

export function saveWorkout(data: Omit<PersistedWorkout, "savedAt">): void {
  const record = identified({ ...data, savedAt: Date.now() });
  const { ownerUid, clientWorkoutId: id } = record;
  if (isClosed(closedKey(ownerUid, id))) return;
  if (hasPendingWorkoutSave(ownerUid, id)) {
    clearWorkout(record.runStartedAt, ownerUid, id);
    return;
  }

  const tab = preference(ownerUid);
  const previous = tab.get();
  if (previous?.id !== id) {
    const draft = ghostDraft(ownerUid);
    const selected = draft.get();
    if (selected != null && ghostRun(ownerUid, id).set(selected)) draft.remove();
    tab.set({ id });
  }
  const key = workoutKey(ownerUid, id);
  const fallback = sessionJson<IdentifiedWorkout>(key);
  // Keep a same-tab checkpoint when browser mode or quota prevents a durable write.
  if (localJson(key).set(record)) fallback.remove();
  else fallback.set(record);
}

export function purgeExpiredWorkout(): void {
  for (const key of allKeys(`${SNAPSHOT_KEY}:`)) {
    const record = readWorkout(key);
    if (record && isExpired(record)) removeCheckpoint(record.runStartedAt, record.ownerUid, record.clientWorkoutId);
  }
  for (const key of allKeys(CLOSED_PREFIX)) {
    if (!isClosed(key)) {
      localJson(key).remove();
      sessionJson(key).remove();
    }
  }
  legacyWorkout(legacyLocal);
  legacyWorkout(legacySession);
}

/** Same-tab affinity wins. A fresh tab can recover the sole eligible draft for its account. */
export function loadWorkoutForOwner(ownerUid: string): IdentifiedWorkout | null {
  const tab = preference(ownerUid);
  const preferred = tab.get();
  if (preferred?.id === null) return null;

  const legacyById = new Map<string, IdentifiedWorkout>();
  const local = legacyWorkout(legacyLocal);
  if (local?.ownerUid === ownerUid) {
    const migrated = migrateLegacy(legacyLocal, local);
    legacyById.set(migrated.clientWorkoutId, migrated);
  }
  const session = legacyWorkout(legacySession);
  if (session?.ownerUid === ownerUid) {
    const migrated = migrateLegacy(legacySession, session);
    legacyById.set(migrated.clientWorkoutId, newest(migrated, legacyById.get(migrated.clientWorkoutId)));
  }
  const preferredId = preferred?.id ?? (session?.ownerUid === ownerUid ? session.clientWorkoutId : undefined);

  function eligible(record: IdentifiedWorkout) {
    const { runStartedAt, clientWorkoutId } = record;
    if (isExpired(record) || isClosed(closedKey(ownerUid, clientWorkoutId))) {
      removeCheckpoint(runStartedAt, ownerUid, clientWorkoutId);
      return false;
    }
    if (hasPendingWorkoutSave(ownerUid, clientWorkoutId)) {
      clearWorkout(runStartedAt, ownerUid, clientWorkoutId);
      return false;
    }
    return true;
  }

  if (preferredId) {
    const stored = readWorkout(workoutKey(ownerUid, preferredId));
    const legacy = legacyById.get(preferredId);
    const record = stored ? newest(stored, legacy) : legacy;
    if (!record || !eligible(record)) {
      tab.set({ id: null });
      return null;
    }
    tab.set({ id: preferredId });
    return record;
  }

  const candidates = new Map(legacyById);
  for (const key of allKeys(ownerPrefix(ownerUid))) {
    const record = readWorkout(key);
    if (record) candidates.set(record.clientWorkoutId, newest(record, candidates.get(record.clientWorkoutId)));
  }
  const available = [...candidates.values()].filter(eligible);
  if (available.length !== 1) return null;
  const [record] = available;
  tab.set({ id: record.clientWorkoutId });
  return record;
}

/** Remove only the selected owner's workout, including its migration sources and ghost. */
export function clearWorkout(runStartedAt: number, ownerUid: string, id: string | null): void {
  if (!id) return;
  const current = readWorkout(workoutKey(ownerUid, id));
  if (current && current.runStartedAt !== runStartedAt) return;
  // Prevent a still-open copy of this draft from writing it again after its queue entry is cleared.
  const marker = closedKey(ownerUid, id);
  const now = Date.now();
  if (!localJson(marker).set(now)) sessionJson(marker).set(now);
  removeCheckpoint(runStartedAt, ownerUid, id);
}

function removeCheckpoint(runStartedAt: number, ownerUid: string, id: string) {
  const key = workoutKey(ownerUid, id);
  localJson(key).remove();
  sessionJson(key).remove();
  for (const store of [legacyLocal, legacySession]) {
    const record = legacyWorkout(store);
    if (record?.ownerUid === ownerUid && record.clientWorkoutId === id
      && record.runStartedAt === runStartedAt) store.remove();
  }
  parkPreference(ownerUid, id);
  ghostRun(ownerUid, id).remove();
  const ghost = legacyGhost.get();
  if (ghost?.ownerUid === ownerUid && ghost.clientWorkoutId === id) legacyGhost.remove();
}

type LegacyGhost = { workoutId: number; ownerUid: string | null; clientWorkoutId?: string };
const legacyGhost = localJson<LegacyGhost>(GHOST_KEY);
const legacyGhostSession = sessionJson<{ workoutId: number }>(GHOST_KEY);

function ghostDraft(ownerUid: string) {
  return sessionJson<number>(`${GHOST_KEY}_draft:${encodeURIComponent(ownerUid)}`);
}

function ghostRun(ownerUid: string, id: string) {
  const key = `${GHOST_KEY}:${encodeURIComponent(ownerUid)}:${encodeURIComponent(id)}`;
  const durable = localJson<number>(key);
  const fallback = sessionJson<number>(key);
  return {
    get: () => fallback.get() ?? durable.get(),
    set: (value: number) => {
      if (!durable.set(value)) return fallback.set(value);
      fallback.remove();
      return true;
    },
    remove: () => {
      durable.remove();
      fallback.remove();
    },
  };
}

function ghostOwner(): string | null {
  try {
    return getStoredAuthUid();
  } catch {
    return null;
  }
}

export function saveGhostSelection(workoutId: number): void {
  const ownerUid = ghostOwner();
  if (!ownerUid) return;
  const id = preference(ownerUid).get()?.id;
  if (id) ghostRun(ownerUid, id).set(workoutId);
  else ghostDraft(ownerUid).set(workoutId);
}

export function loadGhostSelection(): number | null {
  const ownerUid = ghostOwner();
  if (!ownerUid) return null;
  const tab = preference(ownerUid).get();
  const id = tab ? tab.id : loadWorkoutForOwner(ownerUid)?.clientWorkoutId;
  const legacy = legacyGhost.get();
  if (!id) {
    return ghostDraft(ownerUid).get()
      ?? (legacy?.ownerUid === ownerUid && !legacy.clientWorkoutId ? legacy.workoutId : null);
  }
  const saved = ghostRun(ownerUid, id).get();
  if (saved != null) return saved;
  return legacy?.ownerUid === ownerUid && legacy.clientWorkoutId === id ? legacy.workoutId : null;
}

export function clearGhostSelection(): void {
  legacyGhostSession.remove();
  const ownerUid = ghostOwner();
  if (!ownerUid) return;
  const id = preference(ownerUid).get()?.id;
  if (id) ghostRun(ownerUid, id).remove();
  ghostDraft(ownerUid).remove();
  const saved = legacyGhost.get();
  if (saved?.ownerUid === ownerUid && saved.clientWorkoutId === (id ?? undefined)) legacyGhost.remove();
}
