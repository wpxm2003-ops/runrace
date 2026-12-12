// @vitest-environment jsdom

import type { User } from "firebase/auth";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { mutate, SWRConfig, unstable_serialize, useSWRConfig } from "swr";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAppCache, bindAppMutate } from "@/lib/swrMutate";

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn(), clearBannerRowsCache: vi.fn() }));

vi.mock("@/lib/api/client", () => ({
  apiFetch: mocks.apiFetch,
  anonymousFetch: vi.fn(),
  uploadMultipart: vi.fn(),
}));
vi.mock("@/lib/healthConnectBannerCache", () => ({ clearBannerRowsCache: mocks.clearBannerRowsCache }));

import { createIndoorRun, createWorkout, deleteWorkout, importWorkouts } from "@/lib/api/workouts";
import type { IndoorRunCreateBody, WorkoutCreateBody, WorkoutImportItem } from "@/lib/api/types";

const user = { uid: "u1" } as User;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const writes: [string, () => Promise<unknown>][] = [
  ["GPS 저장", () => createWorkout({} as WorkoutCreateBody, user)],
  ["실내런 저장", () => createIndoorRun({} as IndoorRunCreateBody, user)],
  ["삭제", () => deleteWorkout(1, user)],
  ["가져오기", () => importWorkouts([], user)],
];

beforeEach(() => {
  mocks.apiFetch.mockReset();
  mocks.clearBannerRowsCache.mockReset();
});

describe("운동 기록을 바꾸는 요청은 끝나면 Health Connect 배너 캐시를 비운다", () => {
  it.each(writes)("%s — 성공", async (_name, call) => {
    const res = deferred<unknown>();
    mocks.apiFetch.mockReturnValue(res.promise);
    const pending = call();
    // 응답 전에 비우면 진행 중 배너 읽기가 바뀌기 전 목록을 다시 담을 수 있다 — 끝난 뒤에 비운다.
    expect(mocks.clearBannerRowsCache).not.toHaveBeenCalled();
    res.resolve({ imported: [], skipped: [] });
    await expect(pending).resolves.toEqual({ imported: [], skipped: [] });
    expect(mocks.clearBannerRowsCache).toHaveBeenCalledTimes(1);
  });

  it.each(writes)("%s — 실패(서버는 저장했는데 응답만 끊겼을 수 있다)", async (_name, call) => {
    const error = new TypeError("network down");
    mocks.apiFetch.mockRejectedValue(error);
    await expect(call()).rejects.toBe(error);
    expect(mocks.clearBannerRowsCache).toHaveBeenCalledTimes(1);
  });
});

it("clears restored caches for the writer, including old years and ranges after a partial import", async () => {
  const keys = [
    ["workouts", "summary", "u1"],
    ["workouts", "u1", 2019],
    ["workouts", "range", "u1", "2025-12-30", "2026-01-06"],
    ["personal-bests", "u1"],
    ["workout", 1, "u1"],
    ["workout", 2, "u1"],
    ["workouts", "u2", 2019],
    ["workouts", "range", "u2", "2025-12-30", "2026-01-06"],
  ].map(unstable_serialize);
  const cache = new Map(keys.map((key) => [key, { data: "cached" }]));
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(SWRConfig, { value: { provider: () => cache } }, children);
  const { result } = renderHook(useSWRConfig, { wrapper });
  bindAppCache(result.current.cache);
  bindAppMutate(result.current.mutate);
  try {
    const first = { externalApp: "a.b", externalId: "one", replaceWorkoutIds: [1] } as WorkoutImportItem;
    const second = { ...first, externalId: "two", replaceWorkoutIds: [2] };
    mocks.apiFetch
      .mockResolvedValueOnce({ imported: [{ externalApp: "a.b", externalId: "one", recordId: 3 }], skipped: [] })
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValueOnce({
        imported: [],
        skipped: [{ externalApp: "a.b", externalId: "two", reason: "DUPLICATE_EXTERNAL" }],
      });
    await importWorkouts([first], user);
    await expect(importWorkouts([second], user)).rejects.toThrow("network down");
    expect(keys.map((key) => cache.get(key)?.data)).toEqual([
      undefined, undefined, undefined, undefined, undefined, "cached", "cached", "cached",
    ]);
    await importWorkouts([second], user);
    expect(cache.get(keys[5])?.data).toBeUndefined();
  } finally {
    bindAppCache(null);
    bindAppMutate(mutate);
  }
});
