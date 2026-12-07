// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { SWRConfig, useSWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChallengeDetail, PendingApproval, RejectedApproval } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  fetchPending: vi.fn(),
  fetchRejected: vi.fn(),
  vote: vi.fn(),
}));

vi.mock("@/lib/api/challenges", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/challenges")>()),
  fetchPendingApprovals: mocks.fetchPending,
  fetchRejectedApprovals: mocks.fetchRejected,
}));
vi.mock("@/lib/api/workouts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/workouts")>()),
  voteIndoorRun: mocks.vote,
}));
vi.mock("@/lib/api/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/errors")>()),
  reportClientError: vi.fn(),
}));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null }, firebaseApp: {} }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" } }));

import { useIndoorRunApprovals } from "@/app/challenges/_components/useIndoorRunApprovals";
import { usePendingApprovals } from "@/lib/api/challengeHooks";
import { bindAppMutate } from "@/lib/swrMutate";

function pendingCard(workoutId: number, app = "com.app"): PendingApproval {
  return {
    challengeWorkoutId: workoutId,
    workoutId,
    submitterNickname: "러너",
    distanceM: 5000,
    durationSec: 1800,
    approvedCount: 0,
    totalVoters: 2,
    myVote: null,
    canVote: true,
    workoutType: "IMPORTED",
    externalApp: app,
  } as unknown as PendingApproval;
}

function rejectedCard(workoutId: number): RejectedApproval {
  return { challengeWorkoutId: workoutId, workoutId, rejectorNicknames: ["나"] } as unknown as RejectedApproval;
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

function MutateBinder() {
  const { mutate } = useSWRConfig();
  bindAppMutate(mutate);
  return null;
}

function withCache(children: React.ReactNode) {
  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
      <MutateBinder />
      {children}
    </SWRConfig>
  );
}

const detail = {
  isMember: true,
  hasStarted: true,
  currentUserId: "me",
  members: [{ userId: "me", nickname: "나" }],
} as unknown as ChallengeDetail;

type Api = ReturnType<typeof useIndoorRunApprovals>;

function Harness({ user, raceId, onApi, onError }: {
  user: User;
  raceId: number;
  onApi: (api: Api) => void;
  onError: (message: string) => void;
}) {
  const api = useIndoorRunApprovals({ id: raceId, user, detail, mutateDetail: async () => undefined, onError });
  onApi(api);
  return null;
}

beforeEach(() => {
  mocks.fetchPending.mockReset();
  mocks.fetchRejected.mockReset();
  mocks.vote.mockReset();
});

afterEach(() => cleanup());

describe("승인 카드 확인 세대", () => {
  function Probe({ raceId, log }: { raceId: number; log: (number[] | null)[] }) {
    const { data } = usePendingApprovals(raceId, { uid: "me" } as User, true);
    log.push(data ? data.map((c) => c.workoutId) : null);
    return null;
  }

  it("다른 키로 갔다가 돌아오면 새로 확인하기 전에는 이전 카드를 보여 주지 않는다", async () => {
    const log: (number[] | null)[] = [];
    mocks.fetchPending.mockImplementation(async (raceId: number) => [pendingCard(raceId)]);
    const view = render(withCache(<Probe raceId={1} log={log} />));
    await waitFor(() => expect(log.at(-1)).toEqual([1]));

    const race2 = deferred<PendingApproval[]>();
    mocks.fetchPending.mockImplementation((raceId: number) =>
      raceId === 2 ? race2.promise : new Promise(() => {}),
    );
    view.rerender(withCache(<Probe raceId={2} log={log} />));
    const backTo1 = log.length;
    view.rerender(withCache(<Probe raceId={1} log={log} />));

    // 레이스 1로 돌아왔지만 이번 활성화의 응답은 아직 없다 — 캐시에 남은 레이스 1 카드를 그리지 않는다.
    await waitFor(() => expect(mocks.fetchPending).toHaveBeenCalledTimes(3));
    expect(log.slice(backTo1).every((v) => v === null)).toBe(true);
  });

  it("첫 조회가 끝나기 전에 떠났다가 돌아오면 새로 조회해 카드를 보여 준다", async () => {
    const log: (number[] | null)[] = [];
    const firstRace1 = deferred<PendingApproval[]>();
    mocks.fetchPending.mockImplementation((raceId: number) =>
      raceId === 1 ? firstRace1.promise : new Promise(() => {}),
    );
    const view = render(withCache(<Probe raceId={1} log={log} />));
    await waitFor(() => expect(mocks.fetchPending).toHaveBeenCalledTimes(1));

    view.rerender(withCache(<Probe raceId={2} log={log} />));
    await waitFor(() => expect(mocks.fetchPending).toHaveBeenCalledTimes(2));

    mocks.fetchPending.mockImplementation(async (raceId: number) => [pendingCard(raceId * 10)]);
    view.rerender(withCache(<Probe raceId={1} log={log} />));

    // 이전 활성화의 레이스 1 요청이 아직 진행 중이어도 이번 활성화에서 새로 받는다.
    await waitFor(() => expect(mocks.fetchPending).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(log.at(-1)).toEqual([10]));

    // 늦게 끝난 옛 요청은 새 응답을 덮지 않는다.
    await act(async () => {
      firstRace1.resolve([pendingCard(1)]);
      await firstRace1.promise;
    });
    expect(log.at(-1)).toEqual([10]);
  });
});

describe("투표 롤백·재조회", () => {
  it("계정이 바뀐 뒤 늦게 실패한 이전 투표는 새 계정의 카드를 덮지 않는다", async () => {
    let api!: Api;
    const onError = vi.fn();
    mocks.fetchRejected.mockResolvedValue([]);
    mocks.fetchPending.mockImplementation(async (_raceId: number, user: User) =>
      user.uid === "a" ? [pendingCard(1, "com.a")] : [pendingCard(2, "com.b")],
    );
    const vote = deferred<void>();
    mocks.vote.mockReturnValue(vote.promise);
    const view = render(withCache(
      <Harness user={{ uid: "a" } as User} raceId={5} onApi={(a) => (api = a)} onError={onError} />,
    ));
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([1]));

    let voting!: Promise<void>;
    act(() => {
      voting = api.onVote(1, true);
    });
    view.rerender(withCache(
      <Harness user={{ uid: "b" } as User} raceId={5} onApi={(a) => (api = a)} onError={onError} />,
    ));
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([2]));

    await act(async () => {
      vote.reject(new Error("API 500"));
      await voting;
    });

    expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([2]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("반려 첫 조회가 끝나기 전에 거절해도, 성공 뒤 반려 목록을 다시 받아 늦게 온 옛 응답에 덮이지 않는다", async () => {
    let api!: Api;
    const firstRejected = deferred<RejectedApproval[]>();
    mocks.fetchPending
      .mockResolvedValueOnce([pendingCard(1)])
      .mockResolvedValue([]);
    mocks.fetchRejected
      .mockReturnValueOnce(firstRejected.promise)
      .mockResolvedValue([rejectedCard(1)]);
    mocks.vote.mockResolvedValue(undefined);
    render(withCache(<Harness user={{ uid: "me" } as User} raceId={5} onApi={(a) => (api = a)} onError={vi.fn()} />));
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([1]));

    await act(async () => {
      await api.onVote(1, false);
    });
    await waitFor(() => expect(api.rejectedApprovals.map((c) => c.workoutId)).toEqual([1]));

    // 투표 전에 보낸 첫 반려 조회가 이제야 빈 목록으로 돌아와도 무시된다.
    await act(async () => firstRejected.resolve([]));
    expect(api.rejectedApprovals.map((c) => c.workoutId)).toEqual([1]);
    expect(api.pendingApprovals).toEqual([]);
  });

  it("한 투표가 실패해도 그 사이 성공한 다른 카드의 반려는 되돌리지 않는다", async () => {
    let api!: Api;
    const onError = vi.fn();
    // 서버 상태: 처음엔 두 장 대기. 2번 반려가 성공하면 대기 [1], 반려 [2].
    let serverPending = [pendingCard(1), pendingCard(2)];
    let serverRejected: RejectedApproval[] = [];
    mocks.fetchPending.mockImplementation(async () => serverPending);
    mocks.fetchRejected.mockImplementation(async () => serverRejected);
    const vote1 = deferred<void>();
    mocks.vote.mockImplementation((workoutId: number) => {
      if (workoutId === 1) return vote1.promise;
      serverPending = [pendingCard(1)];
      serverRejected = [{ ...rejectedCard(2), workoutType: "IMPORTED", externalApp: "com.app" } as RejectedApproval];
      return Promise.resolve();
    });
    render(withCache(<Harness user={{ uid: "me" } as User} raceId={5} onApi={(a) => (api = a)} onError={onError} />));
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([1, 2]));

    let voting1!: Promise<void>;
    act(() => {
      voting1 = api.onVote(1, false);
    });
    // 낙관적 반려 카드는 출처 앱 표시에 필요한 항목을 그대로 싣고, 가져온 기록의 운동 시간은 싣지 않는다.
    await waitFor(() => expect(api.rejectedApprovals.map((c) => c.workoutId)).toEqual([1]));
    expect(api.rejectedApprovals[0]).toMatchObject({ workoutType: "IMPORTED", externalApp: "com.app", durationSec: null });

    await act(async () => {
      await api.onVote(2, false);
    });
    await waitFor(() => expect(api.rejectedApprovals.map((c) => c.workoutId)).toEqual([2]));

    await act(async () => {
      vote1.reject(new Error("API 500"));
      await voting1;
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([1]);
    expect(api.rejectedApprovals.map((c) => c.workoutId)).toEqual([2]);
  });

  it("재방문 첫 조회가 투표 뒤 재조회에 밀려 버려지면, 재조회가 끝날 때까지 이전 방문 카드를 보여 주지 않는다", async () => {
    let api!: Api;
    const harness = (raceId: number) =>
      withCache(<Harness user={{ uid: "me" } as User} raceId={raceId} onApi={(a) => (api = a)} onError={vi.fn()} />);
    mocks.fetchPending.mockResolvedValue([pendingCard(1)]);
    mocks.fetchRejected.mockResolvedValue([rejectedCard(100)]);
    mocks.vote.mockResolvedValue(undefined);
    const view = render(harness(7));
    await waitFor(() => expect(api.rejectedApprovals.map((r) => r.workoutId)).toEqual([100]));

    view.rerender(harness(8));
    const revisit = deferred<RejectedApproval[]>();
    const refetch = deferred<RejectedApproval[]>();
    mocks.fetchRejected.mockReset();
    mocks.fetchRejected.mockReturnValueOnce(revisit.promise).mockReturnValueOnce(refetch.promise);
    view.rerender(harness(7));
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([1]));

    let voting!: Promise<void>;
    act(() => {
      voting = api.onVote(1, true);
    });
    await waitFor(() => expect(mocks.fetchRejected).toHaveBeenCalledTimes(2));

    // SWR이 버리는 첫 응답으로 확인하면 캐시에 남은 이전 방문 카드(100)가 보인다.
    await act(async () => revisit.resolve([rejectedCard(200)]));
    expect(api.rejectedApprovals).toEqual([]);

    await act(async () => {
      refetch.resolve([rejectedCard(300)]);
      await voting;
    });
    expect(api.rejectedApprovals.map((r) => r.workoutId)).toEqual([300]);
  });

  it("다른 레이스에 갔다가 돌아온 뒤 늦게 실패한 이전 방문의 투표는 새 방문 카드에 롤백을 쓰지 않는다", async () => {
    let api!: Api;
    const onError = vi.fn();
    const harness = (raceId: number) =>
      withCache(<Harness user={{ uid: "me" } as User} raceId={raceId} onApi={(a) => (api = a)} onError={onError} />);
    mocks.fetchPending.mockResolvedValue([pendingCard(1)]);
    mocks.fetchRejected.mockResolvedValue([]);
    const vote = deferred<void>();
    mocks.vote.mockReturnValue(vote.promise);
    const view = render(harness(9));
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([1]));
    let voting!: Promise<void>;
    act(() => {
      voting = api.onVote(1, true);
    });

    // 떠난 사이 다른 구성원이 반려해 서버에는 대기 카드가 없다. 롤백 뒤 재조회는 실패한다고 둔다.
    view.rerender(harness(10));
    mocks.fetchPending.mockResolvedValue([]);
    mocks.fetchRejected.mockResolvedValue([rejectedCard(1)]);
    view.rerender(harness(9));
    await waitFor(() => expect(api.rejectedApprovals.map((r) => r.workoutId)).toEqual([1]));
    mocks.fetchPending.mockRejectedValue(new Error("network"));

    await act(async () => {
      vote.reject(new Error("API 500"));
      await voting;
    });

    expect(api.pendingApprovals).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("다른 레이스에 갔다가 돌아온 뒤 성공한 이전 방문의 투표도 카드를 서버에서 다시 받는다", async () => {
    let api!: Api;
    const harness = (raceId: number) =>
      withCache(<Harness user={{ uid: "me" } as User} raceId={raceId} onApi={(a) => (api = a)} onError={vi.fn()} />);
    mocks.fetchPending.mockResolvedValue([pendingCard(1)]);
    mocks.fetchRejected.mockResolvedValue([]);
    const vote = deferred<void>();
    mocks.vote.mockReturnValue(vote.promise);
    const view = render(harness(12));
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.workoutId)).toEqual([1]));
    let voting!: Promise<void>;
    act(() => {
      voting = api.onVote(1, true);
    });

    // 재방문 첫 조회는 투표가 서버에 반영되기 전 상태(myVote null)를 받았다.
    view.rerender(harness(13));
    view.rerender(harness(12));
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.myVote)).toEqual([null]));

    mocks.fetchPending.mockResolvedValue([{ ...pendingCard(1), myVote: true, approvedCount: 1 }]);
    await act(async () => {
      vote.resolve();
      await voting;
    });
    await waitFor(() => expect(api.pendingApprovals.map((c) => c.myVote)).toEqual([true]));
  });
});
