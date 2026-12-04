import { describe, expect, it } from "vitest";
import {
  boardEntries,
  formatPacerKm,
  formatPacerPace,
  formatPacerProgressKm,
  pacerDailyKm,
  pacerFinishAt,
  pacerForecast,
  pacerInsertIndex,
  pacerKmAt,
  pacerLevel,
  pacerOutcome,
  visibleBoardEntries,
} from "@/lib/pacer";
import type { ChallengeMember, PacerInfo } from "@/lib/api/types";

function member(
  userId: string,
  totalKm: number,
  finishedAt: string | null = null,
): ChallengeMember {
  return {
    userId,
    nickname: userId,
    totalKm: String(totalKm),
    remainingKm: "0",
    progressPercent: 0,
    finished: finishedAt != null,
    finishedAt,
    finalRank: null,
    isRival: false,
    liveActive: false,
  };
}

function pacer(totalKm: number, finishedAt: string | null = null): PacerInfo {
  return {
    paceSecPerKm: 450,
    dailyRunMinutes: 30,
    totalKm: String(totalKm),
    progressPercent: 0,
    finished: finishedAt != null,
    finishedAt,
  };
}

const T1 = "2026-12-05T10:00:00Z";
const T2 = "2026-12-05T12:00:00Z";
const T3 = "2026-12-06T09:00:00Z";

describe("formatPacerPace", () => {
  it("shows the pace per km", () => {
    expect(formatPacerPace(450, "km")).toBe(`7'30"/km`);
  });

  it("converts to per-mile when the unit is miles", () => {
    expect(formatPacerPace(450, "mi")).toBe(`12'04"/mi`);
  });
});

describe("pacerInsertIndex", () => {
  it("goes last before the race starts (join order list)", () => {
    const ms = [member("a", 0), member("b", 0)];
    expect(pacerInsertIndex(ms, pacer(0), false)).toBe(2);
  });

  it("sits between people by distance when nobody finished", () => {
    const ms = [member("a", 6), member("b", 3)];
    expect(pacerInsertIndex(ms, pacer(4), true)).toBe(1);
  });

  it("goes behind people with the same distance", () => {
    const ms = [member("a", 4)];
    expect(pacerInsertIndex(ms, pacer(4), true)).toBe(1);
  });

  it("never passes a finisher while unfinished", () => {
    const ms = [member("a", 10, T1), member("b", 2)];
    expect(pacerInsertIndex(ms, pacer(9), true)).toBe(1);
  });

  it("orders among finishers by finish time", () => {
    const ms = [member("a", 10, T1), member("b", 10, T3), member("c", 5)];
    expect(pacerInsertIndex(ms, pacer(10, T2), true)).toBe(1);
  });
});

describe("boardEntries / visibleBoardEntries", () => {
  it("keeps human rank numbers unchanged around the pacer", () => {
    const ms = [member("a", 6), member("b", 3)];
    const entries = boardEntries(ms, pacer(4), true);
    expect(entries.map((e) => (e.kind === "pacer" ? "P" : `${e.member.userId}${e.index}`)))
      .toEqual(["a0", "P", "b1"]);
  });

  it("returns only people when there is no pacer", () => {
    const ms = [member("a", 1)];
    expect(boardEntries(ms, null, true)).toHaveLength(1);
  });

  it("always shows the pacer even when its spot is collapsed", () => {
    const ms = Array.from({ length: 8 }, (_, i) => member(`m${i}`, 20 - i));
    const entries = boardEntries(ms, pacer(1), true);
    const visible = visibleBoardEntries(entries, 5);
    expect(visible).toHaveLength(6);
    expect(visible[5].kind).toBe("pacer");
  });

  it("keeps the pacer in place when it is inside the visible part", () => {
    const ms = Array.from({ length: 8 }, (_, i) => member(`m${i}`, 20 - i));
    const visible = visibleBoardEntries(boardEntries(ms, pacer(18.5), true), 5);
    expect(visible.map((e) => e.kind)).toEqual([
      "member", "member", "pacer", "member", "member", "member",
    ]);
  });
});

describe("pacerOutcome", () => {
  it("beats an unfinished pacer by finishing", () => {
    expect(pacerOutcome(member("me", 10, T2), pacer(8)).result).toBe("beat");
  });

  it("compares finish times when both finished", () => {
    expect(pacerOutcome(member("me", 10, T1), pacer(10, T2)).result).toBe("beat");
    const behind = pacerOutcome(member("me", 10, T3), pacer(10, T2));
    expect(behind).toEqual({ result: "behind", gapSec: 75600, gapKm: null });
  });

  it("is a tie at the same finish time", () => {
    expect(pacerOutcome(member("me", 10, T2), pacer(10, T2)).result).toBe("tie");
  });

  it("compares distance when neither finished", () => {
    expect(pacerOutcome(member("me", 9), pacer(8)).result).toBe("beat");
    expect(pacerOutcome(member("me", 8), pacer(8)).result).toBe("tie");
    const behind = pacerOutcome(member("me", 5), pacer(8));
    expect(behind.result).toBe("behind");
    if (behind.result === "behind") expect(behind.gapKm).toBeCloseTo(3);
  });

  it("is behind when only the pacer finished", () => {
    const o = pacerOutcome(member("me", 7), pacer(10, T2));
    expect(o).toEqual({ result: "behind", gapSec: null, gapKm: 3 });
  });
});

// 백엔드 PacerTest와 같은 예시값 — 두 계산이 어긋나면 폼 미리보기가 실제 레이스와 달라진다.
describe("pacer rule (mirrors backend Pacer.java)", () => {
  /** 토요일 00:00 KST. */
  const SAT = Date.parse("2026-12-05T00:00:00+09:00");
  /** 일요일 23:59:59 KST — 공개 주말 레이스와 같은 모양. */
  const SUN_END = Date.parse("2026-12-06T23:59:59+09:00");
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;

  it("runs 30 minutes a day: 7:30 → 4km, 6:30 → ~4.6km, 5:30 → ~5.5km", () => {
    expect(pacerDailyKm(450)).toBe(4);
    expect(formatPacerKm(pacerDailyKm(450), "km")).toBe("4km");
    expect(formatPacerKm(pacerDailyKm(390), "km")).toBe("4.6km");
    expect(formatPacerKm(pacerDailyKm(330), "km")).toBe("5.5km");
    expect(formatPacerKm(pacerDailyKm(450), "mi")).toBe("2.5mi");
  });

  it("labels each pace with an intensity", () => {
    expect(pacerLevel(450)).toBe("easy");
    expect(pacerLevel(390)).toBe("normal");
    expect(pacerLevel(330)).toBe("fast");
    expect(pacerLevel(400)).toBeNull();
  });

  it("accumulates evenly inside each 24h slot", () => {
    expect(pacerKmAt(SAT, SUN_END, 450, SAT - 3 * HOUR)).toBe(0);
    expect(pacerKmAt(SAT, SUN_END, 450, SAT + DAY)).toBeCloseTo(4, 3);
    expect(pacerKmAt(SAT, SUN_END, 450, SAT + 6 * HOUR)).toBeCloseTo(1, 3);
  });

  it("fills a whole day's distance even in a short last slot", () => {
    const start = Date.parse("2026-12-04T14:00:00+09:00");
    const end = start + 9 * HOUR;
    expect(pacerKmAt(start, end, 450, start + 270 * 60_000)).toBeCloseTo(2, 3);
    expect(pacerKmAt(start, end, 450, end)).toBeCloseTo(4, 3);
  });

  it("stops at the end of the race", () => {
    expect(pacerKmAt(SAT, SUN_END, 450, SUN_END)).toBeCloseTo(8, 3);
    expect(pacerKmAt(SAT, SUN_END, 450, SUN_END + 3 * DAY)).toBeCloseTo(8, 3);
  });

  it("finishes at the end of the slot when the goal lands on a slot boundary", () => {
    expect(pacerFinishAt(SAT, SUN_END, 8, 450)).toBe(SUN_END);
  });

  it("keeps adding slots when the race has no end", () => {
    expect(pacerFinishAt(SAT, null, 12, 450)).toBe(SAT + 3 * DAY);
  });

  it("finishes a weekend 10km on day 2 at 5:30", () => {
    const finish = pacerFinishAt(SAT, SUN_END, 10, 330)!;
    expect(finish).toBeGreaterThan(SAT + DAY);
    expect(finish).toBeLessThan(SUN_END);
  });

  it("7-day 30km: 7:30 ends at 28km, 6:30 finishes on the last day", () => {
    const end = SAT + 7 * DAY;
    expect(pacerFinishAt(SAT, end, 30, 450)).toBeNull();
    const finish = pacerFinishAt(SAT, end, 30, 390)!;
    expect(finish).toBeGreaterThan(end - DAY);
    expect(finish).toBeLessThanOrEqual(end);
  });
});

describe("pacerForecast", () => {
  const START = "2026-12-05T00:00";
  const WEEK_END = "2026-12-12T00:00";

  it("says how far the pacer gets when it can't finish", () => {
    expect(pacerForecast(START, WEEK_END, 30, 450)).toEqual({ kind: "short", finalKm: 28 });
    expect(pacerForecast(START, "2026-12-06T23:59", 10, 450)).toEqual({ kind: "short", finalKm: 8 });
  });

  it("says which day the pacer finishes", () => {
    expect(pacerForecast(START, WEEK_END, 30, 390)).toEqual({ kind: "finish", day: 7 });
    expect(pacerForecast(START, "2026-12-06T23:59", 10, 330)).toEqual({ kind: "finish", day: 2 });
    expect(pacerForecast(START, WEEK_END, 8, 450)).toEqual({ kind: "finish", day: 2 });
  });

  it("hides when the period or goal is missing", () => {
    expect(pacerForecast(START, "", 30, 450)).toBeNull();
    expect(pacerForecast("", WEEK_END, 30, 450)).toBeNull();
    expect(pacerForecast(START, WEEK_END, Number.NaN, 450)).toBeNull();
    expect(pacerForecast(START, WEEK_END, 0, 450)).toBeNull();
    expect(pacerForecast(WEEK_END, START, 30, 450)).toBeNull();
    expect(pacerForecast(START, WEEK_END, 30, 0)).toBeNull();
  });
});

describe("formatPacerProgressKm", () => {
  it("shows one decimal, rounded down so it never looks finished early", () => {
    expect(formatPacerProgressKm("12.000", "km")).toBe("12.0km");
    expect(formatPacerProgressKm("29.970", "km")).toBe("29.9km");
    expect(formatPacerProgressKm(4.6, "km")).toBe("4.6km");
  });
});
