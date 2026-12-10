import { localJson } from "./safeStorage";
import type { WorkoutFinishSnapshot } from "./workoutTrack";
import type { GhostRaceResult } from "./ghostRace";
import type { CreateWorkoutResponse, NsmSessionLogBody } from "./api/types";

/** 서버가 확인하기 전까지 보관하는, 종료된 운동과 연결된 훈련 기록. */
export type PendingWorkoutSave = {
  ownerUid: string;
  snapshot: WorkoutFinishSnapshot;
  ghostWorkoutId: number | null;
  ghostResult: GhostRaceResult | null;
  ghostLabel: string | null;
  showNsmCta: boolean;
  nsmLog: NsmSessionLogBody | null;
  /** 운동 저장은 확인됐고 NSM 세션만 남았으면 이 응답의 운동 ID로 재시도한다. */
  savedWorkout?: CreateWorkoutResponse;
};

const legacyKey = "runrace_workout_pending_save";
const legacyStore = localJson<PendingWorkoutSave>(legacyKey);

function ownerPrefix(ownerUid: string): string {
  return `${legacyKey}:${encodeURIComponent(ownerUid)}:`;
}

function workoutStore(ownerUid: string, clientWorkoutId: string) {
  return localJson<PendingWorkoutSave>(ownerPrefix(ownerUid) + clientWorkoutId);
}

// 기기 저장소에 쓰지 못했을 때(용량 초과·저장소 차단)의 메모리 사본. 앱을 닫으면 사라지지만,
// 이것 때문에 운동 종료를 막지는 않는다 — 막으면 사용자가 운동을 끝낼 방법이 없다.
const memoryOnly = new Map<string, PendingWorkoutSave>();

function recordKey(ownerUid: string, clientWorkoutId: string): string {
  return ownerPrefix(ownerUid) + clientWorkoutId;
}

/**
 * 운동마다 키를 분리해 여러 탭에서 서로 다른 운동을 저장해도 덮어쓰지 않는다.
 * 기기에 보관했으면 true. 못 했으면 메모리에만 남기고 false — 재시도 목록에는 그대로 보인다.
 */
export function savePendingWorkoutSave(data: PendingWorkoutSave): boolean {
  const key = recordKey(data.ownerUid, data.snapshot.clientWorkoutId);
  if (workoutStore(data.ownerUid, data.snapshot.clientWorkoutId).set(data)) {
    memoryOnly.delete(key);
    return true;
  }
  memoryOnly.set(key, data);
  return false;
}

/** 이 운동의 저장 대기 사본이 메모리에만 있는지(앱을 닫으면 사라지는지). */
export function isPendingWorkoutSaveMemoryOnly(ownerUid: string, clientWorkoutId: string): boolean {
  return memoryOnly.has(recordKey(ownerUid, clientWorkoutId));
}

export function clearPendingWorkoutSave(ownerUid: string, clientWorkoutId: string): void {
  const old = legacyStore.get();
  if (old?.ownerUid === ownerUid && old.snapshot.clientWorkoutId === clientWorkoutId) {
    legacyStore.remove();
  }
  memoryOnly.delete(recordKey(ownerUid, clientWorkoutId));
  workoutStore(ownerUid, clientWorkoutId).remove();
}

export function hasPendingWorkoutSave(ownerUid: string, clientWorkoutId: string): boolean {
  if (memoryOnly.has(recordKey(ownerUid, clientWorkoutId))) return true;
  if (workoutStore(ownerUid, clientWorkoutId).get()?.ownerUid === ownerUid) return true;
  const old = legacyStore.get();
  return old?.ownerUid === ownerUid && old.snapshot.clientWorkoutId === clientWorkoutId;
}

export function isPendingWorkoutStorageKey(key: string | null, ownerUid: string): boolean {
  return key == null || key === legacyKey || key.startsWith(ownerPrefix(ownerUid));
}

export function loadPendingWorkoutSaves(ownerUid: string): PendingWorkoutSave[] {
  const records = new Map<string, PendingWorkoutSave>();
  const old = legacyStore.get();
  if (old?.ownerUid === ownerUid) records.set(old.snapshot.clientWorkoutId, old);
  const prefix = ownerPrefix(ownerUid);
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const record = localJson<PendingWorkoutSave>(key).get();
      if (record?.ownerUid === ownerUid) records.set(record.snapshot.clientWorkoutId, record);
    }
  } catch {
    // SSR / storage unavailable.
  }
  // 메모리 사본이 기기 사본보다 새것이다(기기 쓰기가 실패한 뒤의 갱신).
  for (const [key, record] of memoryOnly) {
    if (key.startsWith(prefix) && record.ownerUid === ownerUid) records.set(record.snapshot.clientWorkoutId, record);
  }
  return [...records.values()].sort((a, b) => a.snapshot.endedAt.localeCompare(b.snapshot.endedAt));
}
