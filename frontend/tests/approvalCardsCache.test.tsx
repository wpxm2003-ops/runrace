// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { SWRConfig, unstable_serialize, useSWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/apiError";
import type { PendingApproval } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  fetchPending: vi.fn(),
  fetchRejected: vi.fn(),
}));

vi.mock("@/lib/api/challenges", () => ({
  fetchPendingApprovals: mocks.fetchPending,
  fetchRejectedApprovals: mocks.fetchRejected,
  DEFAULT_PAGE_SIZE: 20,
}));
vi.mock("@/lib/api/errors", () => ({ reportClientError: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));

import { usePendingApprovals } from "@/lib/api/challengeHooks";
import { bindAppMutate } from "@/lib/swrMutate";
import { isPersistentSwrCacheKey } from "@/lib/swrCacheProvider";

function card(app: string): PendingApproval {
  return { challengeWorkoutId: 1, workoutId: 9, workoutType: "IMPORTED", externalApp: app } as unknown as PendingApproval;
}

function MutateBinder() {
  const { mutate } = useSWRConfig();
  bindAppMutate(mutate);
  return null;
}

function Probe({ user, log }: { user: User; log: (string | null)[] }) {
  const { data } = usePendingApprovals(5, user, true);
  log.push(data ? data.map((c) => (c as unknown as { externalApp: string }).externalApp).join(",") : null);
  return null;
}

function withCache(map: Map<string, unknown>, children: React.ReactNode) {
  return (
    <SWRConfig value={{ provider: () => map as Map<string, never>, dedupingInterval: 0, shouldRetryOnError: false }}>
      <MutateBinder />
      {children}
    </SWRConfig>
  );
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const keyFor = (uid: string) => unstable_serialize(["challenge", 5, "pending-approvals", uid]);
const cachedData = (map: Map<string, unknown>, uid: string) =>
  (map.get(keyFor(uid)) as { data?: unknown } | undefined)?.data;

beforeEach(() => {
  mocks.fetchPending.mockReset();
});

afterEach(() => cleanup());

describe("승인 카드 — 서버 확인 전에는 그리지 않는다", () => {
  it("같은 uid라도 저장된 카드는 이번 재확인 전에 보이지 않는다", async () => {
    const map = new Map<string, unknown>([[keyFor("a"), { data: [card("com.cached")] }]]);
    const pending = deferred<PendingApproval[]>();
    mocks.fetchPending.mockReturnValue(pending.promise);
    const log: (string | null)[] = [];

    render(withCache(map, <Probe user={{ uid: "a" } as User} log={log} />));
    await waitFor(() => expect(mocks.fetchPending).toHaveBeenCalled());
    expect(log.every((v) => v === null)).toBe(true);

    await act(async () => pending.resolve([card("com.fresh")]));
    await waitFor(() => expect(log.at(-1)).toBe("com.fresh"));
    expect(log).not.toContain("com.cached");
  });

  it("401이 오면 카드가 보이지 않고 그 키의 캐시도 지운다", async () => {
    const map = new Map<string, unknown>([[keyFor("a"), { data: [card("com.cached")] }]]);
    mocks.fetchPending.mockRejectedValue(new ApiError(401, "API 401"));
    const log: (string | null)[] = [];

    render(withCache(map, <Probe user={{ uid: "a" } as User} log={log} />));
    await waitFor(() => expect(mocks.fetchPending).toHaveBeenCalled());
    await waitFor(() => expect(cachedData(map, "a")).toBeUndefined());

    expect(log.every((v) => v === null)).toBe(true);
  });

  it("구성원에서 비구성원 계정으로 바뀌고 403이 와도 이전 계정 카드가 보이지 않는다", async () => {
    // 같은 세션에서 이전 계정이 훅으로 받아 둔 메모리 캐시(SWR이 원래 키를 _k로 함께 둔다).
    const map = new Map<string, unknown>([
      [keyFor("member"), { data: [card("com.member")], _k: ["challenge", 5, "pending-approvals", "member"] }],
    ]);
    mocks.fetchPending.mockRejectedValue(new ApiError(403, "API 403: not_a_member"));
    const log: (string | null)[] = [];

    render(withCache(map, <Probe user={{ uid: "outsider" } as User} log={log} />));
    await waitFor(() => expect(mocks.fetchPending).toHaveBeenCalled());
    // 계정이 바뀌면 다른 계정의 카드 캐시도 지운다.
    await waitFor(() => expect(cachedData(map, "member")).toBeUndefined());

    expect(log.every((v) => v === null)).toBe(true);
  });

  it("승인 대기·반려 응답은 localStorage에 저장하지 않는다", () => {
    expect(isPersistentSwrCacheKey(keyFor("a"))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "rejected-approvals", "a"]))).toBe(false);
    expect(isPersistentSwrCacheKey(unstable_serialize(["challenge", 5, "head-to-head", "a"]))).toBe(true);
  });
});
