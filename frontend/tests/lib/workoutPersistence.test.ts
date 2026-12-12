import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storeAccessToken } from "@/lib/accessToken";
import { savePendingWorkoutSave, clearPendingWorkoutSave } from "@/lib/workoutPendingSave";
import {
  clearGhostSelection,
  clearWorkout,
  loadGhostSelection,
  loadWorkoutForOwner,
  saveGhostSelection,
  purgeExpiredWorkout,
  saveWorkout,
  type PersistedWorkout,
} from "@/lib/workoutPersistence";

class MemoryStorage {
  private store = new Map<string, string>();

  get length() {
    return this.store.size;
  }

  key(index: number): string | null {
    return [...this.store.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

const baseWorkout: Omit<PersistedWorkout, "savedAt"> = {
  ownerUid: "user-a",
  clientWorkoutId: "run-a",
  status: "running",
  path: [{ lat: 37.5, lng: 127, t: 0 }],
  distanceM: 0,
  runStartedAt: Date.parse("2026-07-30T00:00:00Z"),
  pausedAccumMs: 0,
  pauseStartedAt: null,
  idleAnchor: {
    timeMs: Date.parse("2026-07-30T00:00:00Z"),
    distanceM: 0,
    position: { lat: 37.5, lng: 127 },
  },
  autoPaused: false,
};

const firstKey = "runrace_workout:user-a:run-a";
const secondWorkout = { ...baseWorkout, clientWorkoutId: "run-b", distanceM: 200 };
const secondKey = "runrace_workout:user-a:run-b";

function useTab(storage = new MemoryStorage()) {
  Object.assign(globalThis, { sessionStorage: storage });
  return storage;
}

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = globalThis;
  (globalThis as unknown as { localStorage: unknown }).localStorage = new MemoryStorage();
  useTab();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { localStorage?: unknown }).localStorage;
  delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
});

describe("workoutPersistence owner", () => {
  it("라이브 핑과 최종 저장에 쓸 런 식별자를 그대로 복원한다", () => {
    saveWorkout(baseWorkout);

    expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe("run-a");
  });

  it("같은 Firebase UID만 진행 중 운동을 복원한다", () => {
    saveWorkout(baseWorkout);

    expect(loadWorkoutForOwner("user-a")?.ownerUid).toBe("user-a");
    expect(loadWorkoutForOwner("user-b")).toBeNull();
  });

  it("다른 계정으로 조회해도 원래 소유자의 세션은 보존한다", () => {
    saveWorkout(baseWorkout);

    expect(loadWorkoutForOwner("user-b")).toBeNull();
    expect(loadWorkoutForOwner("user-a")?.path).toEqual(baseWorkout.path);
  });

  it("소유자 정보가 없는 구버전 세션을 현재 계정에 추측 귀속하지 않는다", () => {
    const legacy = { ...baseWorkout, savedAt: Date.now() } as Partial<PersistedWorkout>;
    delete legacy.ownerUid;
    localStorage.setItem("runrace_workout", JSON.stringify(legacy));

    expect(loadWorkoutForOwner("user-a")).toBeNull();
  });

  it("24시간이 지난 세션은 소유자가 맞아도 제거한다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T12:00:00Z"));
    localStorage.setItem(
      "runrace_workout",
      JSON.stringify({
        ...baseWorkout,
        savedAt: Date.parse("2026-07-29T11:59:59Z"),
      }),
    );

    expect(loadWorkoutForOwner("user-a")).toBeNull();
    expect(localStorage.getItem("runrace_workout")).toBeNull();
  });

  it("명시적으로 운동을 지우면 어느 계정에서도 복원되지 않는다", () => {
    saveWorkout(baseWorkout);
    clearWorkout(baseWorkout.runStartedAt, baseWorkout.ownerUid, "run-a");

    expect(loadWorkoutForOwner("user-a")).toBeNull();
  });

  it("이전 앱 버전의 sessionStorage 세션을 localStorage로 옮겨 복원한다", () => {
    sessionStorage.setItem(
      "runrace_workout",
      JSON.stringify({ ...baseWorkout, savedAt: Date.now() }),
    );

    expect(loadWorkoutForOwner("user-a")?.ownerUid).toBe("user-a");
    expect(localStorage.getItem(firstKey)).not.toBeNull();
    expect(sessionStorage.getItem("runrace_workout")).toBeNull();
  });

  it("두 구버전 슬롯이 모두 있으면 이 탭의 세션을 먼저 복원한다", () => {
    const savedAt = Date.now();
    localStorage.setItem("runrace_workout", JSON.stringify({ ...baseWorkout, savedAt }));
    sessionStorage.setItem("runrace_workout", JSON.stringify({ ...secondWorkout, savedAt }));
    expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe("run-b");
    expect(localStorage.getItem(firstKey)).not.toBeNull();
    expect(localStorage.getItem(secondKey)).not.toBeNull();
    expect(localStorage.getItem("runrace_workout")).toBeNull();
    expect(sessionStorage.getItem("runrace_workout")).toBeNull();
  });

  it("이전 저장본을 옮길 수 없으면 원본에 같은 ID로 접근한다", () => {
    const old = { ...baseWorkout, clientWorkoutId: undefined, savedAt: Date.now() };
    localStorage.setItem("runrace_workout", JSON.stringify(old));
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    const id = loadWorkoutForOwner("user-a")?.clientWorkoutId;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe(id);
    expect(localStorage.getItem("runrace_workout")).not.toBeNull();
  });
});

describe("workoutPersistence 다중 탭", () => {
  it("동일 계정의 동시 운동을 각각 저장하고 자기 탭에서 각각 복원한다", () => {
    const first = useTab();
    saveWorkout(baseWorkout);
    const second = useTab();
    saveWorkout(secondWorkout);

    useTab(first);
    expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe("run-a");
    useTab(second);
    expect(loadWorkoutForOwner("user-a")).toMatchObject({ clientWorkoutId: "run-b", distanceM: 200 });
    expect(localStorage.getItem(firstKey)).not.toBeNull();
    expect(localStorage.getItem(secondKey)).not.toBeNull();
  });

  it("새 탭에서 후보가 여러 개면 기록을 보관하고 고유한 후보가 되면 복원한다", () => {
    saveWorkout(baseWorkout);
    useTab();
    saveWorkout(secondWorkout);
    useTab();
    expect(loadWorkoutForOwner("user-a")).toBeNull();
    expect(localStorage.getItem(firstKey)).not.toBeNull();
    expect(localStorage.getItem(secondKey)).not.toBeNull();
    clearWorkout(baseWorkout.runStartedAt, "user-a", "run-b");
    expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe("run-a");
  });

  it("같은 런은 계속 갱신한다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T00:00:00Z"));
    saveWorkout(baseWorkout);

    vi.setSystemTime(new Date("2026-07-30T00:00:20Z"));
    saveWorkout({ ...baseWorkout, distanceM: 500 });

    expect(loadWorkoutForOwner("user-a")?.distanceM).toBe(500);
  });

  it("동일한 시작 시각과 ID라도 계정별 선호와 삭제를 분리한다", () => {
    saveWorkout(baseWorkout);
    saveWorkout({ ...baseWorkout, ownerUid: "user-b", distanceM: 300 });
    expect(loadWorkoutForOwner("user-b")?.distanceM).toBe(300);
    expect(loadWorkoutForOwner("user-a")?.distanceM).toBe(0);
    clearWorkout(baseWorkout.runStartedAt, "user-b", "run-a");
    expect(loadWorkoutForOwner("user-b")).toBeNull();
    expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe("run-a");
  });

  it("완료한 운동을 삭제해도 다른 탭 운동으로 바꿔 붙이지 않는다", () => {
    const first = useTab();
    saveWorkout(baseWorkout);
    useTab();
    saveWorkout(secondWorkout);
    useTab(first);
    clearWorkout(baseWorkout.runStartedAt, "user-a", "run-a");
    expect(loadWorkoutForOwner("user-a")).toBeNull();
    expect(localStorage.getItem(secondKey)).not.toBeNull();
    useTab();
    expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe("run-b");
  });

  it("localStorage 쓰기가 막혀도 같은 탭에서 최신 체크포인트를 복원한다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(baseWorkout.runStartedAt);
    saveWorkout(baseWorkout);
    const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    saveWorkout({ ...baseWorkout, distanceM: 700 });
    expect(loadWorkoutForOwner("user-a")?.distanceM).toBe(700);
    expect(sessionStorage.getItem(firstKey)).not.toBeNull();
    write.mockRestore();
    saveWorkout({ ...baseWorkout, distanceM: 800 });
    expect(loadWorkoutForOwner("user-a")?.distanceM).toBe(800);
    expect(sessionStorage.getItem(firstKey)).toBeNull();
  });

  it("종료 대기 중인 운동만 복구에서 제외하고 같은 운동의 새 체크포인트도 막는다", () => {
    const first = useTab();
    saveWorkout(baseWorkout);
    useTab();
    saveWorkout(secondWorkout);
    const date = new Date(baseWorkout.runStartedAt).toISOString();
    savePendingWorkoutSave({
      ownerUid: "user-a",
      snapshot: {
        clientWorkoutId: "run-a", startedAt: date, startedAtLocal: date, endedAt: date,
        durationSec: 1, distanceM: 0, calories: 0, avgPaceSecPerKm: null, path: baseWorkout.path,
      },
      ghostWorkoutId: null, ghostResult: null, ghostLabel: null, showNsmCta: false, nsmLog: null,
    });
    try {
      useTab(first);
      expect(loadWorkoutForOwner("user-a")).toBeNull();
      saveWorkout(baseWorkout);
      expect(localStorage.getItem(firstKey)).toBeNull();
      expect(localStorage.getItem(secondKey)).not.toBeNull();
      useTab();
      expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe("run-b");
    } finally {
      clearPendingWorkoutSave("user-a", "run-a");
    }
    useTab(first);
    saveWorkout(baseWorkout);
    expect(loadWorkoutForOwner("user-a")).toBeNull();
    expect(localStorage.getItem(firstKey)).toBeNull();
    expect(localStorage.getItem(secondKey)).not.toBeNull();
  });
});

describe("purgeExpiredWorkout", () => {
  it("인증·소유자와 무관하게 만료된 스냅샷을 지운다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T00:00:00Z"));
    saveWorkout(baseWorkout);
    saveWorkout({ ...baseWorkout, ownerUid: "user-b" });

    vi.setSystemTime(new Date("2026-07-31T00:00:01Z"));
    saveWorkout(secondWorkout);
    purgeExpiredWorkout();

    expect(localStorage.getItem(firstKey)).toBeNull();
    expect(localStorage.getItem("runrace_workout:user-b:run-a")).toBeNull();
    expect(loadWorkoutForOwner("user-a")?.clientWorkoutId).toBe("run-b");
  });

  it("만료 전이면 건드리지 않는다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-30T00:00:00Z"));
    saveWorkout(baseWorkout);

    vi.setSystemTime(new Date("2026-07-30T23:00:00Z"));
    purgeExpiredWorkout();

    expect(loadWorkoutForOwner("user-a")?.ownerUid).toBe("user-a");
  });
});

describe("유령 선택 저장", () => {
  it("저장한 계정으로만 복원한다", () => {
    storeAccessToken("jwt-a", "user-a");
    saveGhostSelection(7);
    expect(loadGhostSelection()).toBe(7);

    storeAccessToken("jwt-b", "user-b");
    expect(loadGhostSelection()).toBeNull();
  });

  it("두 탭의 유령 선택은 각 운동에서 복원된다", () => {
    storeAccessToken("jwt-a", "user-a");
    const first = useTab();
    saveGhostSelection(7);
    saveWorkout(baseWorkout);
    expect(loadGhostSelection()).toBe(7);

    useTab();
    saveWorkout(secondWorkout);
    saveGhostSelection(8);
    expect(loadGhostSelection()).toBe(8);
    clearWorkout(baseWorkout.runStartedAt, "user-a", "run-b");
    useTab(first);
    expect(loadGhostSelection()).toBe(7);
  });

  it("런 스냅샷을 지우면 유령 선택도 지운다", () => {
    storeAccessToken("jwt-a", "user-a");
    saveWorkout(baseWorkout);
    saveGhostSelection(7);
    clearWorkout(baseWorkout.runStartedAt, "user-a", "run-a");
    expect(loadGhostSelection()).toBeNull();
  });

  it("구버전 sessionStorage 선택은 복원하지 않고 지운다", () => {
    storeAccessToken("jwt-a", "user-a");
    sessionStorage.setItem("runrace_workout_ghost", JSON.stringify({ workoutId: 3 }));
    expect(loadGhostSelection()).toBeNull();
    clearGhostSelection();
    expect(sessionStorage.getItem("runrace_workout_ghost")).toBeNull();
  });
});
