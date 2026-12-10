import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPendingWorkoutSave,
  hasPendingWorkoutSave,
  isPendingWorkoutSaveMemoryOnly,
  loadPendingWorkoutSaves,
  savePendingWorkoutSave,
  type PendingWorkoutSave,
} from "@/lib/workoutPendingSave";
import type { WorkoutFinishSnapshot } from "@/lib/workoutTrack";

/**
 * 이 프로젝트의 vitest 환경은 "node"(vitest.config.ts)라 window/localStorage가 기본으로는
 * 없다. localJson(safeStorage.ts)이 요구하는 최소 Storage 인터페이스만 메모리로 흉내낸다.
 */
class MemoryStorage {
  private store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  key(index: number): string | null {
    return [...this.store.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = globalThis;
  (globalThis as unknown as { localStorage: unknown }).localStorage = new MemoryStorage();
});

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

function makeSnapshot(clientWorkoutId: string): WorkoutFinishSnapshot {
  return {
    clientWorkoutId,
    startedAt: "2026-07-29T00:00:00.000Z",
    startedAtLocal: "2026-07-29T09:00:00",
    endedAt: "2026-07-29T00:30:00.000Z",
    durationSec: 1800,
    distanceM: 5000,
    calories: 300,
    avgPaceSecPerKm: 360,
    path: [{ lat: 37.5, lng: 127.0, t: 0 }],
  };
}

function makeData(clientWorkoutId: string, ownerUid = "user-a"): PendingWorkoutSave {
  return {
    ownerUid,
    snapshot: makeSnapshot(clientWorkoutId),
    ghostWorkoutId: 1,
    ghostResult: { overlapDistanceM: 500, myTimeMs: 1000, ghostTimeMs: 1100, deltaMs: -100 },
    ghostLabel: "5.0km",
    showNsmCta: false,
    nsmLog: null,
  };
}

describe("workoutPendingSave", () => {
  it("저장 없이는 빈 목록을 반환한다", () => {
    expect(loadPendingWorkoutSaves("user-a")).toEqual([]);
  });

  it("save → load가 왕복된다(같은 uid)", () => {
    const data = makeData("client-workout-1");
    expect(savePendingWorkoutSave(data)).toBe(true);
    expect(loadPendingWorkoutSaves("user-a")).toEqual([data]);
  });

  it("같은 운동 ID의 다른 계정 데이터는 조회하거나 지우지 않는다", () => {
    const data = makeData("client-workout-1", "user-a");
    const other = makeData("client-workout-1", "user-b");
    savePendingWorkoutSave(data);
    savePendingWorkoutSave(other);
    expect(loadPendingWorkoutSaves("user-b")).toEqual([other]);
    clearPendingWorkoutSave("user-b", other.snapshot.clientWorkoutId);
    expect(loadPendingWorkoutSaves("user-a")).toEqual([data]);
    expect(loadPendingWorkoutSaves("user-b")).toEqual([]);
  });

  it("다른 uid로 로드해도 원래 데이터는 지우지 않는다 — 원래 소유자가 나중에 복구할 수 있다", () => {
    const data = makeData("client-workout-1", "user-a");
    savePendingWorkoutSave(data);
    expect(loadPendingWorkoutSaves("user-b")).toEqual([]);
    expect(loadPendingWorkoutSaves("user-a")).toEqual([data]);
  });

  it("clientWorkoutId가 일치하면 지운다", () => {
    savePendingWorkoutSave(makeData("client-workout-1"));
    clearPendingWorkoutSave("user-a", "client-workout-1");
    expect(loadPendingWorkoutSaves("user-a")).toEqual([]);
  });

  it("두 번째 운동을 보관해서 저장해도 첫 번째 미저장 운동을 복구할 수 있다", () => {
    const first = makeData("client-workout-1");
    const second = makeData("client-workout-2");
    savePendingWorkoutSave(first);
    savePendingWorkoutSave(second);
    expect(loadPendingWorkoutSaves("user-a")).toEqual([first, second]);
    clearPendingWorkoutSave("user-a", "client-workout-2");
    expect(loadPendingWorkoutSaves("user-a")).toEqual([first]);
  });

  it("보관된 게 없을 때 지워도 에러 없이 아무 일도 없다", () => {
    expect(() => clearPendingWorkoutSave("user-a", "client-workout-1")).not.toThrow();
    expect(loadPendingWorkoutSaves("user-a")).toEqual([]);
  });

  it("업데이트 후 구버전 슬롯을 복원하고 같은 운동의 새 체크포인트만 사용한다", () => {
    const legacy = makeData("client-workout-1");
    localStorage.setItem("runrace_workout_pending_save", JSON.stringify(legacy));
    expect(loadPendingWorkoutSaves("user-a")).toEqual([legacy]);
    expect(hasPendingWorkoutSave("user-a", "client-workout-1")).toBe(true);

    const checkpoint = { ...legacy, savedWorkout: { id: 15, personalBest: null } };
    savePendingWorkoutSave(checkpoint);
    expect(loadPendingWorkoutSaves("user-a")).toEqual([checkpoint]);
    clearPendingWorkoutSave("user-a", "client-workout-1");
    expect(loadPendingWorkoutSaves("user-a")).toEqual([]);
  });

  it("저장 용량이 부족하면 false를 돌려주고 메모리 사본으로 재시도 목록에 남긴다", () => {
    const first = makeData("client-workout-1");
    const second = makeData("client-workout-2");
    savePendingWorkoutSave(first);
    const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(savePendingWorkoutSave(second)).toBe(false);
    blocked.mockRestore();

    expect(loadPendingWorkoutSaves("user-a")).toEqual([first, second]);
    expect(hasPendingWorkoutSave("user-a", "client-workout-2")).toBe(true);
    expect(isPendingWorkoutSaveMemoryOnly("user-a", "client-workout-2")).toBe(true);
    expect(isPendingWorkoutSaveMemoryOnly("user-a", "client-workout-1")).toBe(false);
    expect(loadPendingWorkoutSaves("user-b")).toEqual([]);

    clearPendingWorkoutSave("user-a", "client-workout-2");
    expect(isPendingWorkoutSaveMemoryOnly("user-a", "client-workout-2")).toBe(false);
    expect(loadPendingWorkoutSaves("user-a")).toEqual([first]);
  });

  it("기기 쓰기가 다시 되면 메모리 사본을 기기 사본으로 옮긴다", () => {
    const data = makeData("client-workout-1");
    const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    savePendingWorkoutSave(data);
    blocked.mockRestore();

    expect(savePendingWorkoutSave(data)).toBe(true);
    expect(isPendingWorkoutSaveMemoryOnly("user-a", "client-workout-1")).toBe(false);
    expect(loadPendingWorkoutSaves("user-a")).toEqual([data]);
    clearPendingWorkoutSave("user-a", "client-workout-1");
  });
});
