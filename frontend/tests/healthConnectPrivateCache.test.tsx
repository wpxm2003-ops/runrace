// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { SWRConfig, unstable_serialize } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChallengeWorkoutListItem, WorkoutShare } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  fetchPublic: vi.fn(),
  fetchMember: vi.fn(),
  signOut: vi.fn(async () => {}),
}));

vi.mock("@/lib/api/challenges", () => ({
  fetchChallengeWorkoutsPublic: mocks.fetchPublic,
  fetchChallengeWorkoutsAsMember: mocks.fetchMember,
  DEFAULT_PAGE_SIZE: 20,
}));
vi.mock("@/lib/api/errors", () => ({ reportClientError: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));
vi.mock("firebase/auth", () => ({ signOut: mocks.signOut }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn() }));
vi.mock("@/lib/AuthProvider", () => ({ AUTH_HINT_KEY: "runrace_auth_hint" }));

import { useChallengeWorkouts } from "@/lib/api/challengeHooks";
import { logout } from "@/lib/auth";
import { createSwrCacheProvider, isPersistentSwrCacheKey } from "@/lib/swrCacheProvider";
import { bindAppMutate } from "@/lib/swrMutate";

function row(workoutType: string): ChallengeWorkoutListItem {
  return { userId: "u", nickname: "러너", workoutType, distanceM: 1000 } as unknown as ChallengeWorkoutListItem;
}

function share(workoutType: WorkoutShare["workoutType"]): WorkoutShare {
  return { workoutType } as WorkoutShare;
}

const member = { uid: "member" } as User;

type Snapshot = { types: string[] | undefined; isLoading: boolean; error: boolean };

function ListProbe({ user, log }: { user: User | null; log: Snapshot[] }) {
  const { data, isLoading, error } = useChallengeWorkouts(5, user);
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
  mocks.fetchPublic.mockReset();
  mocks.fetchMember.mockReset();
  localStorage.clear();
});

afterEach(() => cleanup());

describe("레이스 운동 목록 — 공개분(익명) + 구성원분(로그인)", () => {
  it("비로그인이면 익명 공개분만 받고 구성원 호출은 하지 않는다", async () => {
    mocks.fetchPublic.mockResolvedValue([row("GPS")]);
    const log: Snapshot[] = [];

    render(withCache(new Map(), <ListProbe user={null} log={log} />));
    await waitFor(() => expect(log.at(-1)?.types).toEqual(["GPS"]));

    expect(mocks.fetchMember).not.toHaveBeenCalled();
  });

  it("구성원 로그인 뒤에는 가져온 기록이 든 구성원분으로 합쳐 보여 준다(그전엔 공개분)", async () => {
    mocks.fetchPublic.mockResolvedValue([row("GPS")]);
    const pending = deferred<ChallengeWorkoutListItem[]>();
    mocks.fetchMember.mockReturnValue(pending.promise);
    const log: Snapshot[] = [];

    render(withCache(new Map(), <ListProbe user={member} log={log} />));
    await waitFor(() => expect(log.at(-1)?.types).toEqual(["GPS"]));
    expect(mocks.fetchMember).toHaveBeenCalledWith(5, member);

    await act(async () => pending.resolve([row("GPS"), row("IMPORTED")]));
    await waitFor(() => expect(log.at(-1)?.types).toEqual(["GPS", "IMPORTED"]));
  });

  it("인증 호출이 실패해도(토큰·Firebase 오류) 공개 목록은 익명으로 뜬다", async () => {
    mocks.fetchPublic.mockResolvedValue([row("GPS"), row("INDOOR")]);
    mocks.fetchMember.mockRejectedValue(new Error("API 401"));
    const log: Snapshot[] = [];

    render(withCache(new Map(), <ListProbe user={member} log={log} />));
    await waitFor(() => expect(mocks.fetchMember).toHaveBeenCalled());
    await waitFor(() => expect(log.at(-1)).toEqual({ types: ["GPS", "INDOOR"], isLoading: false, error: false }));
  });

  it("'불러오는 중'과 '기록 없음'을 구분한다", async () => {
    const pending = deferred<ChallengeWorkoutListItem[]>();
    mocks.fetchPublic.mockReturnValue(pending.promise);
    const log: Snapshot[] = [];

    render(withCache(new Map(), <ListProbe user={null} log={log} />));
    expect(log.at(-1)).toEqual({ types: undefined, isLoading: true, error: false });

    await act(async () => pending.resolve([]));
    await waitFor(() => expect(log.at(-1)).toEqual({ types: [], isLoading: false, error: false }));
  });

  it("계정이 바뀌면 이전 계정의 구성원분을 들고 있지 않는다", async () => {
    const map = new Map<string, unknown>();
    map.set(unstable_serialize(["challenge", 5, "workouts", "member", "member"]), {
      data: [row("GPS"), row("IMPORTED")],
    });
    mocks.fetchPublic.mockResolvedValue([row("GPS")]);
    mocks.fetchMember.mockReturnValue(new Promise(() => {}));
    const log: Snapshot[] = [];

    render(withCache(map, <ListProbe user={{ uid: "other" } as User} log={log} />));
    await waitFor(() => expect(log.at(-1)?.types).toEqual(["GPS"]));

    expect(log.flatMap((s) => s.types ?? [])).not.toContain("IMPORTED");
  });
});

describe("지속 캐시(localStorage)", () => {
  it("공유 기록·레이스 운동 목록(공개분·구성원분)은 저장하지 않는다", () => {
    expect(isPersistentSwrCacheKey(unstable_serialize(["workout-share", 7]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "workouts", "public"]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "workouts", "member", "uid"]))).toBe(false);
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
    map.set(unstable_serialize(["challenge", 5, "workouts", "member", "uid"]), { data: [row("IMPORTED")] });
    const mutateAll = vi.fn(async () => []);
    bindAppMutate(mutateAll as never);

    await logout();

    expect(mutateAll).toHaveBeenCalled();
    expect(map.size).toBe(0);
    expect(localStorage.getItem("runrace_swr_cache")).toBeNull();
    expect(mocks.signOut).toHaveBeenCalled();
  });
});
