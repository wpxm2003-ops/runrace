// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import type { GeoCoords } from "@/lib/backgroundGeo";
import type { PersistedWorkout } from "@/lib/workoutPersistence";
import type { LatLng, WorkoutStartFix } from "@/lib/workoutTrack";
import { creditedPathDistanceMeters } from "@/lib/workoutTrack";
import { useWorkoutSession } from "@/lib/useWorkoutSession";
import { loadPendingWorkoutSaves, savePendingWorkoutSave } from "@/lib/workoutPendingSave";

/*
 * 세션 수명주기 특성 테스트 — 저장(주기·숨김), 새로고침 복원, 계정 전환 보관, 종료 스냅샷,
 * 일시정지·재개, 라이브 핑을 실제 저장·라이브 진행 훅으로 한 번에 돌린다.
 * 런타임 ref 묶음을 바꿀 때 이 경로들이 그대로인지 지키는 용도다.
 */

const mocks = vi.hoisted(() => ({
  startWatch: vi.fn(),
  stopWatch: vi.fn(),
  addListener: vi.fn(),
  postLiveProgress: vi.fn(),
  pauseLiveProgress: vi.fn(),
  clearLiveProgress: vi.fn(),
  warmup: { current: [] as WorkoutStartFix[] },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/workout" }));
vi.mock("@/lib/UnitContext", () => ({ useUnit: () => ({ unit: "km" }) }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/app", () => ({ App: { addListener: mocks.addListener } }));
vi.mock("@/lib/nativePermissions", () => ({ waitForNativePermissions: () => Promise.resolve() }));
vi.mock("@/lib/backgroundGeo", () => ({ startBackgroundWatch: mocks.startWatch }));
vi.mock("@/lib/useWorkoutGpsWarmup", () => ({ useWorkoutGpsWarmup: () => mocks.warmup }));
vi.mock("@/lib/api/challenges", () => ({
  postLiveProgress: mocks.postLiveProgress,
  pauseLiveProgress: mocks.pauseLiveProgress,
  clearLiveProgress: mocks.clearLiveProgress,
}));

const STORAGE_KEY = "runrace_workout";
const M_PER_DEG = 111_195;
const runner = { uid: "runner" } as User;
const other = { uid: "other" } as User;

type Auth = { currentUid: string | null; loading: boolean; user: User | null };
const authFor = (user: User): Auth => ({ currentUid: user.uid, loading: false, user });

function seedWarmup() {
  mocks.warmup.current = [{
    ownerUid: runner.uid, lat: 37.5, lng: 127, accuracyM: 5,
    fixAtMs: Date.now(), receivedAtMs: Date.now(),
  }];
}
function renderSession(auth: Auth = authFor(runner)) {
  return renderHook(({ auth: current }) => useWorkoutSession(
    { title: "Workout", message: "Tracking" }, current,
  ), { initialProps: { auth } });
}
function stored(): PersistedWorkout | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw ? JSON.parse(raw) as PersistedWorkout : null;
}
function persist(snapshot: PersistedWorkout) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
}
async function flush() {
  await act(async () => {});
}
/** 1초 뒤 위도 lat에서 정확도 5m·3m/s 좌표를 받는다. */
function emit(lat: number) {
  vi.setSystemTime(Date.now() + 1_000);
  const onPosition = mocks.startWatch.mock.lastCall![0] as (coords: GeoCoords) => void;
  act(() => onPosition({ latitude: lat, longitude: 127, accuracy: 5, speed: 3 }));
}
function north(meters: number) {
  return 37.5 + meters / M_PER_DEG;
}
function hidePage() {
  Object.defineProperty(document, "hidden", { configurable: true, value: true });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-08T00:00:00Z"));
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("isSecureContext", true);
  Object.defineProperty(navigator, "geolocation", {
    configurable: true, value: { getCurrentPosition: vi.fn() },
  });
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  mocks.startWatch.mockResolvedValue(mocks.stopWatch);
  mocks.addListener.mockResolvedValue({ remove: vi.fn() });
  mocks.postLiveProgress.mockResolvedValue({ challenges: [] });
  mocks.pauseLiveProgress.mockResolvedValue(undefined);
  mocks.clearLiveProgress.mockResolvedValue(undefined);
  seedWarmup();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("workout session lifecycle", () => {
  it("saves the running session when hidden and restores it after a reload", async () => {
    const first = renderSession();
    await act(async () => { first.result.current.start(runner.uid); });
    const startedAt = Date.now();
    emit(north(5));
    emit(north(10));
    emit(north(15));
    const distance = first.result.current.distanceM;
    const path = first.result.current.path;
    expect(path).toHaveLength(4);
    expect(distance).toBeCloseTo(15, 0);

    hidePage();
    const snapshot = stored();
    expect(snapshot).toMatchObject({
      ownerUid: runner.uid,
      status: "running",
      path,
      distanceM: distance,
      runStartedAt: startedAt,
      pausedAccumMs: 0,
      pauseStartedAt: null,
      autoPaused: false,
    });
    expect(snapshot?.clientWorkoutId).toEqual(expect.any(String));
    first.unmount();

    vi.setSystemTime(Date.now() + 60_000);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    const callsBefore = mocks.startWatch.mock.calls.length;
    const second = renderSession();
    await flush();
    expect(second.result.current.status).toBe("running");
    expect(second.result.current.path).toEqual(path);
    expect(second.result.current.distanceM).toBe(distance);
    expect(second.result.current.elapsedSec).toBe(63);
    expect(mocks.startWatch.mock.calls.length).toBe(callsBefore + 1);

    // 앱이 꺼져 있던 동안의 이동은 잇지 않는다(재정박).
    emit(north(75));
    expect(second.result.current.distanceM).toBe(distance);
    expect(second.result.current.path.at(-1)).toMatchObject({ breakBefore: true });
    emit(north(80));
    expect(second.result.current.distanceM).toBeCloseTo(distance + 5, 0);

    // 저장된 식별자를 이어 쓴다.
    hidePage();
    expect(stored()?.clientWorkoutId).toBe(snapshot?.clientWorkoutId);
  });

  it("flushes the running path every 10 seconds", async () => {
    const { result } = renderSession();
    await act(async () => { result.current.start(runner.uid); });
    emit(north(5));
    expect(stored()?.path).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(stored()?.path).toHaveLength(2);
    expect(stored()?.distanceM).toBe(result.current.distanceM);
  });

  it.each([
    { name: "at the idle anchor", anchorAgoMin: 50, pausedAgoMin: 50 },
    // 앵커가 마지막 기록 점보다 과거면 그 점의 시각보다 앞으로는 소급하지 않는다(t 역행 방지).
    { name: "no earlier than the last recorded point", anchorAgoMin: 58, pausedAgoMin: 55 },
  ])("restores an idle-expired running snapshot as auto-paused $name", async ({
    anchorAgoMin, pausedAgoMin,
  }) => {
    const now = Date.now();
    const runStartedAt = now - 60 * 60_000;
    persist({
      ownerUid: runner.uid,
      clientWorkoutId: "run-1",
      status: "running",
      path: [{ lat: 37.5, lng: 127, t: 0 }, { lat: north(500), lng: 127, t: 5 * 60_000 }],
      distanceM: 500,
      runStartedAt,
      pausedAccumMs: 0,
      pauseStartedAt: null,
      idleAnchor: { timeMs: now - anchorAgoMin * 60_000, distanceM: 500 },
      autoPaused: false,
      savedAt: now - 40 * 60_000,
    });
    const { result } = renderSession();
    await flush();
    expect(result.current.status).toBe("paused");
    expect(result.current.autoPaused).toBe(true);
    expect(result.current.elapsedSec).toBe((60 - pausedAgoMin) * 60);
    expect(result.current.distanceM).toBe(500);
    expect(mocks.startWatch).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({
      status: "paused",
      autoPaused: true,
      pauseStartedAt: now - pausedAgoMin * 60_000,
      clientWorkoutId: "run-1",
      idleAnchor: {
        timeMs: now - anchorAgoMin * 60_000,
        distanceM: 500,
        position: { lat: north(500), lng: 127 },
      },
    });
  });

  it("restores a legacy snapshot without distance from the credited path", async () => {
    const now = Date.now();
    const path: LatLng[] = [
      { lat: 37.5, lng: 127, t: 0 },
      { lat: north(50), lng: 127, t: 20_000 },
      { lat: north(350), lng: 127, t: 40_000 },
      { lat: north(400), lng: 127, t: 60_000 },
    ];
    persist({
      ownerUid: runner.uid,
      status: "paused",
      path,
      runStartedAt: now - 5 * 60_000,
      pausedAccumMs: 0,
      pauseStartedAt: now - 60_000,
      savedAt: now - 60_000,
    });
    const { result } = renderSession();
    await flush();
    expect(result.current.status).toBe("paused");
    expect(result.current.autoPaused).toBe(false);
    expect(result.current.elapsedSec).toBe(4 * 60);
    expect(result.current.distanceM).toBe(creditedPathDistanceMeters(path));
    expect(result.current.distanceM).toBeCloseTo(100, 0);
    expect(stored()?.clientWorkoutId).toEqual(expect.any(String));
  });

  it("restores an auto-paused snapshot with its banner flag", async () => {
    const now = Date.now();
    persist({
      ownerUid: runner.uid,
      clientWorkoutId: "run-2",
      status: "paused",
      path: [{ lat: 37.5, lng: 127, t: 0 }, { lat: north(200), lng: 127, t: 60_000 }],
      distanceM: 200,
      runStartedAt: now - 3 * 60 * 60_000,
      pausedAccumMs: 60_000,
      pauseStartedAt: now - 2 * 60 * 60_000,
      autoPaused: true,
      savedAt: now - 60_000,
    });
    const { result } = renderSession();
    await flush();
    expect(result.current.status).toBe("paused");
    expect(result.current.autoPaused).toBe(true);
    expect(result.current.elapsedSec).toBe(59 * 60);
    expect(stored()).toMatchObject({ status: "paused", autoPaused: true, distanceM: 200 });
  });

  it("excludes paused time and reanchors after resume", async () => {
    const { result } = renderSession();
    await act(async () => { result.current.start(runner.uid); });
    emit(north(5));
    emit(north(10));
    act(() => result.current.pause(runner.uid));
    expect(result.current.status).toBe("paused");
    expect(result.current.elapsedSec).toBe(2);
    expect(stored()).toMatchObject({ status: "paused", pauseStartedAt: Date.now() });
    expect(mocks.stopWatch).toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 5 * 60_000);
    await act(async () => { result.current.resume(runner.uid); });
    expect(result.current.status).toBe("running");
    expect(stored()).toMatchObject({ status: "running", pausedAccumMs: 5 * 60_000, pauseStartedAt: null });
    const distance = result.current.distanceM;
    // 일시정지 중 60m 이동 — 공백 기준(120m) 아래라 재정박이 없으면 거리에 붙는다.
    emit(north(70));
    expect(result.current.distanceM).toBe(distance);
    expect(result.current.path.at(-1)).toMatchObject({ breakBefore: true, t: 3_000 });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(result.current.elapsedSec).toBe(4);
  });

  it("parks the session under its owner on an account switch and restores it on return", async () => {
    const { result, rerender } = renderSession();
    await act(async () => { result.current.start(runner.uid); });
    emit(north(5));
    emit(north(10));
    const distance = result.current.distanceM;
    const path = result.current.path;
    const clientWorkoutId = stored()?.clientWorkoutId;

    rerender({ auth: authFor(other) });
    await flush();
    expect(result.current.status).toBe("idle");
    expect(result.current.path).toEqual([]);
    expect(result.current.distanceM).toBe(0);
    expect(mocks.stopWatch).toHaveBeenCalled();
    expect(stored()).toMatchObject({
      ownerUid: runner.uid,
      status: "paused",
      pauseStartedAt: Date.now(),
      autoPaused: false,
      distanceM: distance,
      path,
      clientWorkoutId,
    });
    // 다른 계정으로는 시작해도 이전 런과 섞이지 않는다.
    expect(result.current.start(runner.uid)).toBe(false);

    vi.setSystemTime(Date.now() + 60_000);
    rerender({ auth: authFor(runner) });
    await flush();
    expect(result.current.status).toBe("paused");
    expect(result.current.distanceM).toBe(distance);
    expect(result.current.path).toEqual(path);
    expect(result.current.elapsedSec).toBe(2);
  });

  it("stop returns the finish snapshot, clears storage and the live run", async () => {
    const { result } = renderSession();
    await act(async () => { result.current.start(runner.uid); });
    const startedAt = Date.now();
    const clientWorkoutId = stored()?.clientWorkoutId;
    emit(north(5));
    emit(north(10));
    emit(north(15));
    const path = result.current.path;
    const distance = result.current.distanceM;
    vi.setSystemTime(startedAt + 10 * 60_000);

    let snapshot: ReturnType<typeof result.current.stop> = null;
    act(() => { snapshot = result.current.stop(runner.uid); });
    expect(snapshot).toMatchObject({
      clientWorkoutId,
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date(startedAt + 10 * 60_000).toISOString(),
      durationSec: 600,
      distanceM: Math.round(distance),
      path,
    });
    expect(stored()).toBeNull();
    expect(result.current.status).toBe("idle");
    expect(result.current.path).toEqual([]);
    expect(mocks.pauseLiveProgress).toHaveBeenCalledWith(runner, expect.any(Number));
    expect(result.current.stop(runner.uid)).toBeNull();
  });

  it("keeps the active session until the finish snapshot can be queued", async () => {
    const { result } = renderSession();
    await act(async () => { result.current.start(runner.uid); });
    emit(north(5));
    const active = stored();
    let finished: ReturnType<typeof result.current.stop> = null;
    act(() => { finished = result.current.stop(runner.uid, () => false); });
    expect(finished).toBeNull();
    expect(result.current.status).toBe("running");
    expect(stored()).toEqual(active);

    act(() => {
      finished = result.current.stop(runner.uid, (snapshot) => {
        expect(stored()).toEqual(active);
        return savePendingWorkoutSave({
          ownerUid: runner.uid, snapshot, ghostWorkoutId: null, ghostResult: null,
          ghostLabel: null, showNsmCta: false, nsmLog: null,
        });
      });
    });
    expect(result.current.status).toBe("idle");
    expect(stored()).toBeNull();
    expect(loadPendingWorkoutSaves(runner.uid)).toMatchObject([{ snapshot: finished }]);
  });

  it("reports the live distance of the current run in live pings", async () => {
    const { result } = renderSession();
    await act(async () => { result.current.start(runner.uid); });
    const clientWorkoutId = stored()?.clientWorkoutId;
    expect(mocks.postLiveProgress).toHaveBeenLastCalledWith(
      0, 1, expect.any(Number), clientWorkoutId, runner,
    );
    emit(north(5));
    emit(north(12));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    const [distanceM, elapsedSec, , pingedId, user] = mocks.postLiveProgress.mock.lastCall!;
    expect(distanceM).toBe(Math.round(result.current.distanceM));
    expect(elapsedSec).toBe(result.current.elapsedSec);
    expect(pingedId).toBe(clientWorkoutId);
    expect(user).toBe(runner);
  });
});
