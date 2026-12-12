// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { SWRConfig, unstable_serialize, useSWRConfig } from "swr";
import { unstable_serialize as serializeInfinite } from "swr/infinite";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChallengeWorkoutListItem, ChallengeWorkoutPage, WorkoutShare } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  fetchWorkouts: vi.fn(),
  signOut: vi.fn(async () => {}),
}));

vi.mock("@/lib/api/challenges", () => ({
  fetchChallengeWorkoutPage: mocks.fetchWorkouts,
  DEFAULT_PAGE_SIZE: 20,
}));
vi.mock("@/lib/api/errors", () => ({ reportClientError: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));
vi.mock("firebase/auth", () => ({ signOut: mocks.signOut }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn() }));
vi.mock("@/lib/AuthProvider", () => ({ AUTH_HINT_KEY: "runrace_auth_hint" }));

import { invalidateChallengeWorkouts, useChallengeWorkouts } from "@/lib/api/challengeHooks";
import { logout } from "@/lib/auth";
import { createSwrCacheProvider, isPersistentSwrCacheKey } from "@/lib/swrCacheProvider";
import { bindAppMutate } from "@/lib/swrMutate";

function row(workoutType: string): ChallengeWorkoutListItem {
  return { userId: "u", nickname: "러너", workoutType, distanceM: 1000 } as unknown as ChallengeWorkoutListItem;
}

function share(workoutType: WorkoutShare["workoutType"]): WorkoutShare {
  return { workoutType } as WorkoutShare;
}

type Snapshot = { types: string[] | undefined; isLoading: boolean; error: boolean };

function ListProbe({ log, actions }: {
  log: Snapshot[];
  actions?: (result: ReturnType<typeof useChallengeWorkouts>) => void;
}) {
  const { mutate } = useSWRConfig();
  useEffect(() => bindAppMutate(mutate), [mutate]);
  const result = useChallengeWorkouts(5);
  const { data, isLoading, error } = result;
  actions?.(result);
  log.push({ types: data?.map((w) => w.workoutType), isLoading, error: error != null });
  return null;
}

function withCache(map: Map<string, unknown>, children: React.ReactNode) {
  return (
    <SWRConfig value={{ provider: () => map as Map<string, never>, dedupingInterval: 0 }}>{children}</SWRConfig>
  );
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  mocks.fetchWorkouts.mockReset();
  localStorage.clear();
});

afterEach(() => cleanup());

describe("레이스 운동 목록 — 누구에게나 같은 공개 목록", () => {
  it("익명으로 받은 공개 목록을 그대로 보여 준다(구성원 전용 호출 없음)", async () => {
    mocks.fetchWorkouts.mockResolvedValue({ items: [row("GPS"), row("INDOOR")], nextCursor: null });
    const log: Snapshot[] = [];

    render(withCache(new Map(), <ListProbe log={log} />));
    await waitFor(() => expect(log.at(-1)?.types).toEqual(["GPS", "INDOOR"]));

    expect(mocks.fetchWorkouts).toHaveBeenCalledWith(5, null);
  });

  it("'불러오는 중'과 '기록 없음'을 구분한다", async () => {
    const pending = deferred<ChallengeWorkoutPage>();
    mocks.fetchWorkouts.mockReturnValue(pending.promise);
    const log: Snapshot[] = [];

    render(withCache(new Map(), <ListProbe log={log} />));
    expect(log.at(-1)).toEqual({ types: undefined, isLoading: true, error: false });

    await act(async () => pending.resolve({ items: [], nextCursor: null }));
    await waitFor(() => expect(log.at(-1)).toEqual({ types: [], isLoading: false, error: false }));
  });

  it("실패하면 불러오는 중이 아니라 오류로 표시한다", async () => {
    mocks.fetchWorkouts.mockRejectedValue(new Error("API 500"));
    const log: Snapshot[] = [];

    render(withCache(new Map(), <ListProbe log={log} />));
    await waitFor(() => expect(log.at(-1)).toEqual({ types: undefined, isLoading: false, error: true }));
  });

  it("loads the next cursor on demand and refreshes loaded pages after approval", async () => {
    mocks.fetchWorkouts
      .mockResolvedValueOnce({ items: [row("GPS")], nextCursor: "position-1" })
      .mockResolvedValueOnce({ items: [row("INDOOR")], nextCursor: null })
      .mockResolvedValueOnce({ items: [row("INDOOR")], nextCursor: "position-2" })
      .mockResolvedValueOnce({ items: [row("GPS")], nextCursor: null });
    const log: Snapshot[] = [];
    let latest: ReturnType<typeof useChallengeWorkouts> | undefined;
    render(withCache(new Map(), <ListProbe log={log} actions={(result) => { latest = result; }} />));

    await waitFor(() => expect(log.at(-1)?.types).toEqual(["GPS"]));
    expect(mocks.fetchWorkouts.mock.calls).toEqual([[5, null]]);
    act(() => latest?.loadMore());
    await waitFor(() => expect(log.at(-1)?.types).toEqual(["GPS", "INDOOR"]));
    expect(mocks.fetchWorkouts.mock.calls).toEqual([[5, null], [5, "position-1"]]);

    await act(async () => { await invalidateChallengeWorkouts(5); });
    await waitFor(() => expect(log.at(-1)?.types).toEqual(["INDOOR", "GPS"]));
    expect(mocks.fetchWorkouts.mock.calls.slice(2)).toEqual([[5, null], [5, "position-2"]]);
  });
});

describe("지속 캐시(localStorage)", () => {
  it("공유 기록·레이스 운동 목록은 저장하지 않는다(예전 구성원분 키 포함)", () => {
    expect(isPersistentSwrCacheKey(unstable_serialize(["workout-share", 7]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "workouts"]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "workouts", "member", "uid"]))).toBe(false);
    expect(isPersistentSwrCacheKey(serializeInfinite(() => ["challenge", 5, "workouts", null]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["workouts", "range", "uid", "2026-01-01", "2026-01-02"]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "uid"]))).toBe(true);
  });

  it("예전 버전이 저장한 항목은 불러올 때 버리고, 그 결과를 바로 localStorage에 다시 쓴다", () => {
    const me = [unstable_serialize(["me", "uid"]), { data: { nickname: "러너" } }];
    localStorage.setItem(
      "runrace_swr_cache",
      JSON.stringify([
        [unstable_serialize(["workout-share", 7, "owner"]), { data: share("IMPORTED") }],
        [unstable_serialize(["challenge", 5, "workouts", "uid"]), { data: [row("IMPORTED")] }],
        me,
      ]),
    );

    const map = createSwrCacheProvider();

    expect(Array.from(map.keys())).toEqual([me[0]]);
    expect(JSON.parse(localStorage.getItem("runrace_swr_cache")!)).toEqual([me]);
  });

  it("로그아웃하면 메모리 캐시와 localStorage를 모두 비운다", async () => {
    localStorage.setItem("runrace_swr_cache", JSON.stringify([[unstable_serialize(["me", "uid"]), { data: 1 }]]));
    const map = createSwrCacheProvider();
    map.set(unstable_serialize(["challenge", 5, "workouts"]), { data: [row("GPS")] });
    const mutateAll = vi.fn(async () => []);
    bindAppMutate(mutateAll as never);

    await logout();

    expect(mutateAll).toHaveBeenCalled();
    expect(map.size).toBe(0);
    expect(localStorage.getItem("runrace_swr_cache")).toBeNull();
    expect(mocks.signOut).toHaveBeenCalled();
  });
});
