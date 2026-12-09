// @vitest-environment jsdom
import type { User } from "firebase/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkoutImportItem, WorkoutImportResponse } from "@/lib/api/types";
import type { HealthConnectSession } from "@/lib/healthConnect";

const mocks = vi.hoisted(() => ({
  readRunningSessions: vi.fn(),
  previewWorkoutImport: vi.fn(),
}));

vi.mock("@/lib/healthConnect", () => ({ readRunningSessions: mocks.readRunningSessions }));
vi.mock("@/lib/api", () => ({ previewWorkoutImport: mocks.previewWorkoutImport }));

import { loadImportRows } from "@/app/_components/healthConnect/loadImportRows";

const user = { uid: "u1" } as User;

function session(i: number): HealthConnectSession {
  return {
    id: `s${i}`,
    packageName: "com.app",
    appLabel: "App",
    exerciseType: 56,
    treadmill: false,
    title: null,
    startTime: new Date(Date.UTC(2026, 10, 1) + i * 3_600_000).toISOString(),
    endTime: new Date(Date.UTC(2026, 10, 1) + i * 3_600_000 + 1_800_000).toISOString(),
    startZoneOffsetSeconds: 32400,
    durationSec: 1800,
    distanceM: 5000,
  } as HealthConnectSession;
}

/** 미리보기가 받은 항목을 전부 "새 기록"으로 돌려준다. */
function allNew(items: WorkoutImportItem[]): WorkoutImportResponse {
  return {
    imported: items.map((it) => ({ externalApp: it.externalApp, externalId: it.externalId, recordId: 0 })),
    skipped: [],
    conflicts: [],
    achievements: [],
  } as unknown as WorkoutImportResponse;
}

beforeEach(() => {
  mocks.readRunningSessions.mockReset();
  mocks.previewWorkoutImport.mockReset();
  localStorage.clear();
});

describe("loadImportRows", () => {
  it("150건은 100·50건 두 번에 나눠 차례로 미리보기하고 결과를 합친다", async () => {
    const sessions = Array.from({ length: 150 }, (_, i) => session(i));
    mocks.readRunningSessions.mockResolvedValue(sessions);
    let inFlight = 0;
    mocks.previewWorkoutImport.mockImplementation(async (items: WorkoutImportItem[]) => {
      // 배치는 앞 배치가 끝난 뒤에만 보낸다(병렬 금지).
      expect(inFlight).toBe(0);
      inFlight++;
      await Promise.resolve();
      inFlight--;
      return allNew(items);
    });

    const rows = await loadImportRows(user, new Date());

    expect(mocks.previewWorkoutImport).toHaveBeenCalledTimes(2);
    const [first, second] = mocks.previewWorkoutImport.mock.calls.map((c) => c[0] as WorkoutImportItem[]);
    expect(first).toHaveLength(100);
    expect(second).toHaveLength(50);
    expect(first[0].externalId).toBe("s0");
    expect(second[0].externalId).toBe("s100");
    expect(rows).toHaveLength(150);
    expect(new Set(rows.map((r) => r.session.id))).toEqual(new Set(sessions.map((s) => s.id)));
  });

  it("두 번째 배치가 실패하면 전체가 실패한다", async () => {
    mocks.readRunningSessions.mockResolvedValue(Array.from({ length: 150 }, (_, i) => session(i)));
    mocks.previewWorkoutImport
      .mockImplementationOnce(async (items: WorkoutImportItem[]) => allNew(items))
      .mockRejectedValueOnce(new Error("network"));

    await expect(loadImportRows(user, new Date())).rejects.toThrow("network");
    expect(mocks.previewWorkoutImport).toHaveBeenCalledTimes(2);
  });
});
