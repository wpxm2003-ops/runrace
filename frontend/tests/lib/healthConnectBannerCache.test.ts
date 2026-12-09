// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportRow } from "@/lib/healthConnectImport";
import {
  BANNER_ROWS_TTL_MS,
  clearBannerRowsCache,
  getBannerRows,
  type BannerRows,
} from "@/lib/healthConnectBannerCache";

const start = new Date("2026-12-01T00:00:00Z");

function rows(...ids: string[]): BannerRows {
  return { start, rows: ids.map((id) => ({ key: id }) as unknown as ImportRow) };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function setVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  clearBannerRowsCache();
});

afterEach(() => {
  vi.useRealTimers();
  setVisibility("visible");
});

describe("배너 목록 캐시", () => {
  it("읽는 사이 목록이 바뀌는 일이 있었으면 기다리던 쪽에 이전 결과를 넘기지 않고 다시 읽는다", async () => {
    const first = deferred<BannerRows>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(rows());
    const waiting = getBannerRows("u1", load);
    // 예: 운동 저장 요청이 끝났다 — 방금 저장한 기록은 이제 "새 기록"이 아니다.
    clearBannerRowsCache();
    first.resolve(rows("just-saved"));
    await expect(waiting).resolves.toEqual(rows());
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("다시 들어온 화면이 이전 방문의 읽기를 함께 기다려도 무효화 뒤에는 다시 읽은 결과를 받는다", async () => {
    const first = deferred<BannerRows>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(rows("b"));
    void getBannerRows("u1", load); // 떠난 화면
    const reentered = getBannerRows("u1", load); // 다시 들어온 화면 — 같은 읽기에 붙는다
    expect(load).toHaveBeenCalledTimes(1);
    clearBannerRowsCache();
    first.resolve(rows("a"));
    await expect(reentered).resolves.toEqual(rows("b"));
  });

  it("응답 없이 멈춘 읽기에는 TTL이 지나면 붙지 않고 새로 읽는다", async () => {
    vi.useFakeTimers();
    const load = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(rows("a"));
    void getBannerRows("u1", load);
    void getBannerRows("u1", load);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(BANNER_ROWS_TTL_MS);
    await expect(getBannerRows("u1", load)).resolves.toEqual(rows("a"));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("백그라운드로 가면 담아 둔 목록을 버린다 — 기다리던 쪽은 그대로 받고, 다음 진입은 새로 읽는다", async () => {
    const first = deferred<BannerRows>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(rows("new-run"));
    const waiting = getBannerRows("u1", load);
    setVisibility("hidden");
    first.resolve(rows("a"));
    await expect(waiting).resolves.toEqual(rows("a"));
    expect(load).toHaveBeenCalledTimes(1); // 백그라운드에서 다시 읽지 않는다
    setVisibility("visible");
    await expect(getBannerRows("u1", load)).resolves.toEqual(rows("new-run"));
  });
});
