import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkoutImportResponse } from "@/lib/api/types";
import type { HealthConnectSession } from "@/lib/healthConnect";
import {
  BACKFILL_DAYS,
  addDismissed,
  appDisplayName,
  bannerWindowStart,
  buildImportRows,
  chunk,
  getDismissed,
  getLastSyncedAt,
  importKey,
  isHealthConnectLinked,
  mergeImportResponses,
  setHealthConnectLinked,
  setLastSyncedAt,
  toImportItem,
  wallClockAt,
  withReplacement,
} from "@/lib/healthConnectImport";

class MemoryStorage {
  private store = new Map<string, string>();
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

const SHEALTH = "com.sec.android.app.shealth";

function session(overrides: Partial<HealthConnectSession> = {}): HealthConnectSession {
  return {
    id: "hc-1",
    packageName: SHEALTH,
    appLabel: "Samsung Health",
    exerciseType: 56,
    treadmill: false,
    title: null,
    startTime: "2026-12-03T21:00:00Z",
    endTime: "2026-12-03T21:50:00Z",
    startZoneOffsetSeconds: 9 * 3600,
    durationSec: 2940.4,
    distanceM: 10012.6,
    calories: 612.7,
    ...overrides,
  };
}

const emptyResponse: WorkoutImportResponse = { imported: [], skipped: [], conflicts: [], achievements: [] };

beforeEach(() => {
  vi.stubGlobal("window", { localStorage: new MemoryStorage() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("toImportItem", () => {
  it("Health Connect 세션을 서버 항목으로 바꾼다(반올림, 시작 오프셋 기준 벽시계)", () => {
    expect(toImportItem(session())).toEqual({
      externalId: "hc-1",
      externalApp: SHEALTH,
      startedAt: "2026-12-03T21:00:00Z",
      startedAtLocal: "2026-12-04T06:00:00",
      endedAt: "2026-12-03T21:50:00Z",
      durationSec: 2940,
      distanceM: 10013,
      calories: 613,
    });
  });

  it("거리가 없거나 100m 미만이면 가져오지 않는다", () => {
    expect(toImportItem(session({ distanceM: null }))).toBeNull();
    expect(toImportItem(session({ distanceM: 99.4 }))).toBeNull();
    expect(toImportItem(session({ distanceM: 99.5 }))?.distanceM).toBe(100);
  });

  it("칼로리가 없으면 null로 보내 서버가 추정하게 한다", () => {
    expect(toImportItem(session({ calories: null }))?.calories).toBeNull();
  });
});

describe("wallClockAt", () => {
  it("오프셋으로 기기 벽시계를 만든다(날짜가 바뀌는 경우 포함)", () => {
    expect(wallClockAt("2026-12-31T20:30:00Z", 9 * 3600)).toBe("2027-01-01T05:30:00");
    expect(wallClockAt("2026-12-03T02:00:00Z", -5 * 3600)).toBe("2026-12-02T21:00:00");
  });
});

describe("bannerWindowStart", () => {
  const now = new Date("2026-12-04T03:00:00Z");
  it("처음이면 최근 30일", () => {
    expect(bannerWindowStart(null, now).getTime()).toBe(now.getTime() - BACKFILL_DAYS * 86_400_000);
  });
  it("마지막 확인 이틀 전부터(늦게 쓰인 기록 대비), 30일보다 앞서지는 않는다", () => {
    expect(bannerWindowStart("2026-12-03T03:00:00Z", now).toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(bannerWindowStart("2026-09-01T00:00:00Z", now).getTime()).toBe(
      now.getTime() - BACKFILL_DAYS * 86_400_000,
    );
    expect(bannerWindowStart("garbage", now).getTime()).toBe(now.getTime() - BACKFILL_DAYS * 86_400_000);
  });
});

describe("buildImportRows", () => {
  const a = session({ id: "a", startTime: "2026-12-01T21:00:00Z", endTime: "2026-12-01T21:30:00Z" });
  const b = session({ id: "b", startTime: "2026-12-03T21:00:00Z" });
  const c = session({ id: "c", startTime: "2026-12-02T21:00:00Z", endTime: "2026-12-02T21:30:00Z" });
  const tooShort = session({ id: "short", distanceM: 20 });

  const preview: WorkoutImportResponse = {
    imported: [
      { externalApp: SHEALTH, externalId: "a", recordId: null },
      { externalApp: SHEALTH, externalId: "c", recordId: null },
    ],
    skipped: [{ externalApp: SHEALTH, externalId: "old", reason: "DUPLICATE_EXTERNAL" }],
    conflicts: [
      {
        externalApp: SHEALTH,
        externalId: "b",
        reason: "SAME_WORKOUT",
        conflictWith: [
          { recordId: 7, workoutType: "GPS", startedAt: "2026-12-03T21:01:00Z", endedAt: "2026-12-03T21:51:00Z", distanceM: 9900 },
        ],
      },
    ],
    achievements: [],
  };

  it("새 기록과 충돌을 최신순으로, 이미 가져온·숨긴·너무 짧은 기록은 빼고 만든다", () => {
    const rows = buildImportRows([a, b, c, tooShort], preview, new Set([importKey(SHEALTH, "c")]));
    expect(rows.map((r) => [r.item.externalId, r.status])).toEqual([
      ["b", "conflict"],
      ["a", "new"],
    ]);
    expect(rows[0].conflictInBatch).toBe(false);
  });

  it("같은 목록의 다른 앱 기록과 겹치면 바꾸기를 고를 수 없다고 표시한다", () => {
    const rows = buildImportRows(
      [b],
      {
        ...emptyResponse,
        conflicts: [
          {
            externalApp: SHEALTH,
            externalId: "b",
            reason: "SAME_WORKOUT",
            conflictWith: [
              { recordId: null, workoutType: "IMPORTED", startedAt: b.startTime, endedAt: b.endTime, distanceM: 10000 },
            ],
          },
        ],
      },
      new Set(),
    );
    expect(rows[0].conflictInBatch).toBe(true);
  });

  it("바꾸기는 충돌 상대 기록 ID를 모두 싣는다", () => {
    const rows = buildImportRows([b], preview, new Set());
    expect(withReplacement(rows[0]).replaceWorkoutIds).toEqual([7]);
  });
});

describe("chunk · mergeImportResponses", () => {
  it("서버 한도로 나누고 결과를 합친다", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 100)).toEqual([]);
    const merged = mergeImportResponses([
      { ...emptyResponse, imported: [{ externalApp: SHEALTH, externalId: "a", recordId: 1 }] },
      { ...emptyResponse, imported: [{ externalApp: SHEALTH, externalId: "b", recordId: 2 }], achievements: [{ code: "FIRST_RUN", value: null, value2: null }] },
    ]);
    expect(merged.imported).toHaveLength(2);
    expect(merged.achievements).toHaveLength(1);
  });
});

describe("appDisplayName", () => {
  it("아는 앱은 고정 이름, 모르면 기기 이름, 그것도 없으면 패키지", () => {
    expect(appDisplayName(SHEALTH, "삼성 헬스")).toBe("Samsung Health");
    expect(appDisplayName("com.example.run", "My Run")).toBe("My Run");
    expect(appDisplayName("com.example.run")).toBe("com.example.run");
    expect(appDisplayName(null)).toBe("");
  });
});

describe("기기별 연결 상태", () => {
  it("사용자별로 저장하고, 해제하면 마지막 확인·숨김까지 지운다", () => {
    setHealthConnectLinked("u1", true);
    setLastSyncedAt("u1", new Date("2026-12-04T00:00:00Z"));
    addDismissed("u1", ["x", "y"]);
    expect(isHealthConnectLinked("u1")).toBe(true);
    expect(isHealthConnectLinked("u2")).toBe(false);
    expect(getLastSyncedAt("u1")).toBe("2026-12-04T00:00:00.000Z");
    expect([...getDismissed("u1")]).toEqual(["x", "y"]);

    setHealthConnectLinked("u1", false);
    expect(isHealthConnectLinked("u1")).toBe(false);
    expect(getLastSyncedAt("u1")).toBeNull();
    expect(getDismissed("u1").size).toBe(0);
  });

  it("숨김 목록은 중복 없이 최근 500개만 남긴다", () => {
    addDismissed("u1", ["a", "b"]);
    addDismissed("u1", ["a"]);
    expect([...getDismissed("u1")]).toEqual(["b", "a"]);
    addDismissed("u1", Array.from({ length: 600 }, (_, i) => `k${i}`));
    const kept = getDismissed("u1");
    expect(kept.size).toBe(500);
    expect(kept.has("k599")).toBe(true);
    expect(kept.has("a")).toBe(false);
  });
});
