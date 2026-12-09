import type { User } from "firebase/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn(), clearBannerRowsCache: vi.fn() }));

vi.mock("@/lib/api/client", () => ({
  apiFetch: mocks.apiFetch,
  anonymousFetch: vi.fn(),
  uploadMultipart: vi.fn(),
}));
vi.mock("@/lib/healthConnectBannerCache", () => ({ clearBannerRowsCache: mocks.clearBannerRowsCache }));

import { createIndoorRun, createWorkout, deleteWorkout, importWorkouts } from "@/lib/api/workouts";
import type { IndoorRunCreateBody, WorkoutCreateBody } from "@/lib/api/types";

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
    res.resolve({ ok: true });
    await expect(pending).resolves.toEqual({ ok: true });
    expect(mocks.clearBannerRowsCache).toHaveBeenCalledTimes(1);
  });

  it.each(writes)("%s — 실패(서버는 저장했는데 응답만 끊겼을 수 있다)", async (_name, call) => {
    const error = new TypeError("network down");
    mocks.apiFetch.mockRejectedValue(error);
    await expect(call()).rejects.toBe(error);
    expect(mocks.clearBannerRowsCache).toHaveBeenCalledTimes(1);
  });
});
