import { describe, expect, it } from "vitest";
import {
  boardEntries,
  formatPacerPace,
  pacerInsertIndex,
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
