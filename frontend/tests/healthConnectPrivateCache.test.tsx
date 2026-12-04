// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { SWRConfig, unstable_serialize } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChallengeWorkoutListItem, WorkoutShare } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  storedUid: null as string | null,
  fetchWorkoutShare: vi.fn(),
  fetchChallengeWorkouts: vi.fn(),
  signOut: vi.fn(async () => {}),
}));

vi.mock("@/lib/accessToken", () => ({
  getStoredAuthUid: () => mocks.storedUid,
  getAccessToken: () => null,
  isStoredAccessTokenExpired: () => false,
  clearAccessToken: vi.fn(),
}));
vi.mock("@/lib/api/workouts", () => ({ fetchWorkoutShare: mocks.fetchWorkoutShare }));
vi.mock("@/lib/api/challenges", () => ({ fetchChallengeWorkouts: mocks.fetchChallengeWorkouts, DEFAULT_PAGE_SIZE: 20 }));
vi.mock("@/lib/api/errors", () => ({ reportClientError: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));
vi.mock("firebase/auth", () => ({ signOut: mocks.signOut }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn() }));
vi.mock("@/lib/AuthProvider", () => ({ AUTH_HINT_KEY: "runrace_auth_hint" }));

import { useChallengeWorkouts } from "@/lib/api/challengeHooks";
import { useWorkoutShare } from "@/lib/api/workoutHooks";
import { logout } from "@/lib/auth";
import { createSwrCacheProvider, isPersistentSwrCacheKey } from "@/lib/swrCacheProvider";
import { bindAppMutate } from "@/lib/swrMutate";

function share(workoutType: WorkoutShare["workoutType"]): WorkoutShare {
  return { workoutType, distanceM: 5000, durationSec: 1500 } as WorkoutShare;
}

function row(workoutType: string): ChallengeWorkoutListItem {
  return { userId: "u", nickname: "러너", workoutType, distanceM: 1000 } as unknown as ChallengeWorkoutListItem;
}

/** 렌더될 때마다 화면에 그려질 값을 기록한다 — 한 프레임이라도 IMPORTED가 보였는지 본다. */
function ShareProbe({ log }: { log: string[] }) {
  const { data, error } = useWorkoutShare(7, null, false);
  log.push(error ? "error" : (data?.workoutType ?? "none"));
  return null;
}

function ListProbe({ log }: { log: string[][] }) {
  const { data } = useChallengeWorkouts(5, null, false);
  log.push((data ?? []).map((w) => w.workoutType));
  return null;
}

function withCache(map: Map<string, unknown>, children: React.ReactNode) {
  return (
    <SWRConfig value={{ provider: () => map as Map<string, never>, dedupingInterval: 0 }}>{children}</SWRConfig>
  );
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mocks.storedUid = null;
  mocks.fetchWorkoutShare.mockReset();
  mocks.fetchChallengeWorkouts.mockReset();
  localStorage.clear();
});

afterEach(() => cleanup());

describe("운동 공유 — 가져온 기록 캐시", () => {
  it("소유자 → 로그아웃 → 다른 계정: 이전 계정의 IMPORTED 캐시를 그리지 않는다", async () => {
    const map = new Map<string, unknown>();
    map.set(unstable_serialize(["workout-share", 7, "owner"]), { data: share("IMPORTED") });
    mocks.storedUid = "other";
    mocks.fetchWorkoutShare.mockRejectedValue(new Error("API 404"));
    const log: string[] = [];

    render(withCache(map, <ShareProbe log={log} />));
    await waitFor(() => expect(log.at(-1)).toBe("error"));

    expect(log).not.toContain("IMPORTED");
  });

  it("같은 계정 캐시라도 이번 서버 응답으로 확인되기 전에는 IMPORTED를 그리지 않는다", async () => {
    const map = new Map<string, unknown>();
    map.set(unstable_serialize(["workout-share", 7, "owner"]), { data: share("IMPORTED") });
    mocks.storedUid = "owner";
    const pending = deferred<WorkoutShare>();
    mocks.fetchWorkoutShare.mockReturnValue(pending.promise);
    const log: string[] = [];

    render(withCache(map, <ShareProbe log={log} />));
    await waitFor(() => expect(mocks.fetchWorkoutShare).toHaveBeenCalled());
    expect(log).not.toContain("IMPORTED");

    await act(async () => pending.resolve(share("IMPORTED")));
    await waitFor(() => expect(log.at(-1)).toBe("IMPORTED"));
  });

  it("캐시된 IMPORTED가 있어도 서버가 거절(404)하면 끝까지 그리지 않는다", async () => {
    const map = new Map<string, unknown>();
    map.set(unstable_serialize(["workout-share", 7, "anon"]), { data: share("IMPORTED") });
    mocks.fetchWorkoutShare.mockRejectedValue(new Error("API 404"));
    const log: string[] = [];

    render(withCache(map, <ShareProbe log={log} />));
    await waitFor(() => expect(mocks.fetchWorkoutShare).toHaveBeenCalled());
    await waitFor(() => expect(log.at(-1)).toBe("error"));

    expect(log).not.toContain("IMPORTED");
  });

  it("GPS 기록은 기존처럼 캐시를 먼저 그린다", async () => {
    const map = new Map<string, unknown>();
    map.set(unstable_serialize(["workout-share", 7, "anon"]), { data: share("GPS") });
    mocks.fetchWorkoutShare.mockReturnValue(new Promise(() => {}));
    const log: string[] = [];

    render(withCache(map, <ShareProbe log={log} />));

    expect(log[0]).toBe("GPS");
  });
});

describe("레이스 운동 목록 — 가져온 기록 캐시", () => {
  it("캐시에서 먼저 그릴 때는 IMPORTED 행을 빼고, 서버가 빼서 주면 끝까지 보이지 않는다", async () => {
    const map = new Map<string, unknown>();
    map.set(unstable_serialize(["challenge", 5, "workouts", "me"]), { data: [row("GPS"), row("IMPORTED")] });
    mocks.storedUid = "me";
    mocks.fetchChallengeWorkouts.mockResolvedValue([row("GPS")]);
    const log: string[][] = [];

    render(withCache(map, <ListProbe log={log} />));
    await waitFor(() => expect(mocks.fetchChallengeWorkouts).toHaveBeenCalled());
    await waitFor(() => expect(log.at(-1)).toEqual(["GPS"]));

    expect(log.flat()).not.toContain("IMPORTED");
  });

  it("계정이 바뀌면 이전 계정 목록을 들고 있지 않는다(keepPreviousData 끔)", async () => {
    const map = new Map<string, unknown>();
    mocks.storedUid = "member";
    mocks.fetchChallengeWorkouts.mockResolvedValueOnce([row("GPS"), row("IMPORTED")]);
    const log: string[][] = [];

    const view = render(withCache(map, <ListProbe log={log} />));
    await waitFor(() => expect(log.at(-1)).toEqual(["GPS", "IMPORTED"]));

    mocks.storedUid = "outsider";
    const pending = deferred<ChallengeWorkoutListItem[]>();
    mocks.fetchChallengeWorkouts.mockReturnValueOnce(pending.promise);
    const switchedAt = log.length;
    view.rerender(withCache(map, <ListProbe log={log} />));
    await waitFor(() => expect(mocks.fetchChallengeWorkouts).toHaveBeenCalledTimes(2));

    expect(log.slice(switchedAt).flat()).not.toContain("IMPORTED");
    await act(async () => pending.resolve([row("GPS")]));
    await waitFor(() => expect(log.at(-1)).toEqual(["GPS"]));
    expect(log.slice(switchedAt).flat()).not.toContain("IMPORTED");
  });
});

describe("지속 캐시(localStorage)", () => {
  it("공유 기록·레이스 운동 목록은 저장하지 않는다", () => {
    expect(isPersistentSwrCacheKey(unstable_serialize(["workout-share", 7, "anon"]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "workouts", "uid"]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "uid"]))).toBe(true);
  });

  it("예전 버전이 저장해 둔 공유·레이스 목록 캐시는 불러올 때 버린다", () => {
    const old = [
      [unstable_serialize(["workout-share", 7]), { data: share("IMPORTED") }],
      [unstable_serialize(["challenge", 5, "workouts", "public"]), { data: [row("IMPORTED")] }],
      [unstable_serialize(["me", "uid"]), { data: { nickname: "러너" } }],
    ];
    localStorage.setItem("runrace_swr_cache", JSON.stringify(old));

    const map = createSwrCacheProvider();

    expect(Array.from(map.keys())).toEqual([unstable_serialize(["me", "uid"])]);
  });

  it("로그아웃하면 메모리 캐시와 localStorage를 모두 비운다", async () => {
    localStorage.setItem("runrace_swr_cache", JSON.stringify([[unstable_serialize(["me", "uid"]), { data: 1 }]]));
    const map = createSwrCacheProvider();
    map.set(unstable_serialize(["workout-share", 7, "owner"]), { data: share("IMPORTED") });
    const mutateAll = vi.fn(async () => []);
    bindAppMutate(mutateAll as never);

    await logout();

    expect(mutateAll).toHaveBeenCalled();
    expect(map.size).toBe(0);
    expect(localStorage.getItem("runrace_swr_cache")).toBeNull();
    expect(mocks.signOut).toHaveBeenCalled();
  });
});
