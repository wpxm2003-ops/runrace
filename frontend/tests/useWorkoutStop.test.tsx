// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import type { User } from "firebase/auth";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWorkoutStop } from "@/app/workout/_components/useWorkoutStop";
import { ko } from "@/lib/i18n/locales/ko";
import type { WorkoutSessionValue } from "@/lib/WorkoutSessionProvider";
import type { WorkoutFinishSnapshot } from "@/lib/workoutTrack";
import {
  clearPendingWorkoutSave,
  isPendingWorkoutSaveMemoryOnly,
  type PendingWorkoutSave,
} from "@/lib/workoutPendingSave";

const user = { uid: "runner" } as User;
const finished: WorkoutFinishSnapshot = {
  clientWorkoutId: "workout-stop",
  startedAt: "2026-12-06T08:00:00Z",
  startedAtLocal: "2026-12-06T17:00:00",
  endedAt: "2026-12-06T08:30:00Z",
  durationSec: 1800,
  distanceM: 5500,
  calories: 310,
  avgPaceSecPerKm: 327,
  path: [{ lat: 37.5, lng: 127, t: 0 }],
};

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearPendingWorkoutSave(user.uid, finished.clientWorkoutId);
});

it.each(["keep", "discard"] as const)("protects an empty route when the choice is %s", (choice) => {
  const stop = vi.fn((_uid: string, prepareFinish: (snapshot: WorkoutFinishSnapshot) => boolean) =>
    prepareFinish({ ...finished, path: [] }) ? finished : null);
  const discardLiveRun = vi.fn();
  const saveSnapshot = vi.fn();
  const session = {
    path: [], distanceM: 0, clientWorkoutId: finished.clientWorkoutId, stop, discardLiveRun,
  } as unknown as WorkoutSessionValue;
  const { result } = renderHook(() => useWorkoutStop({
    user, session, t: ko, ghost: null, clearGhost: vi.fn(), trainingPlan: null,
    saveSnapshot, currentUserUidRef: { current: user.uid }, setSaveError: vi.fn(),
  }));
  act(() => result.current.requestStop());
  expect(result.current.decision?.canSave).toBe(false);
  act(() => result.current.resolveStop(choice));
  expect(saveSnapshot).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledTimes(choice === "discard" ? 1 : 0);
  expect(discardLiveRun).toHaveBeenCalledTimes(choice === "discard" ? 1 : 0);
});

it.each(["keep", "save", "discard"] as const)("uses the explicit zero meter choice %s", (choice) => {
  const zero = { ...finished, durationSec: 19, distanceM: 0 };
  const stop = vi.fn((_uid: string, prepareFinish: (snapshot: WorkoutFinishSnapshot) => boolean) =>
    prepareFinish(zero) ? zero : null);
  const discardLiveRun = vi.fn();
  const saveSnapshot = vi.fn();
  const { result } = renderHook(() => useWorkoutStop({
    user, t: ko, ghost: null, clearGhost: vi.fn(), trainingPlan: null, saveSnapshot,
    session: { ...zero, stop, discardLiveRun } as unknown as WorkoutSessionValue,
    currentUserUidRef: { current: user.uid }, setSaveError: vi.fn(),
  }));
  act(() => result.current.requestStop());
  expect(result.current.decision?.canSave).toBe(true);
  act(() => result.current.resolveStop(choice));
  expect(stop).toHaveBeenCalledTimes(choice === "keep" ? 0 : 1);
  expect(saveSnapshot).toHaveBeenCalledTimes(choice === "save" ? 1 : 0);
  expect(discardLiveRun).toHaveBeenCalledTimes(choice === "discard" ? 1 : 0);
});

it("기기 저장소에 쓰지 못해도 운동을 종료하고 메모리 사본으로 서버 저장을 이어 간다", async () => {
  const stop = vi.fn((_uid: string, prepareFinish?: (s: WorkoutFinishSnapshot) => boolean) =>
    (prepareFinish ? prepareFinish(finished) : true) ? finished : null);
  const session = {
    distanceM: 5500, path: finished.path, clientWorkoutId: finished.clientWorkoutId, stop, discardLiveRun: vi.fn(),
  } as unknown as WorkoutSessionValue;
  const saveSnapshot = vi.fn<(pending: PendingWorkoutSave) => Promise<void>>().mockResolvedValue();
  const setSaveError = vi.fn();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });

  const { result } = renderHook(() => useWorkoutStop({
    user,
    session,
    t: ko,
    ghost: null,
    clearGhost: vi.fn(),
    trainingPlan: null,
    saveSnapshot,
    currentUserUidRef: { current: user.uid },
    setSaveError,
  }));
  await act(() => result.current.requestStop());

  expect(stop).toHaveBeenCalledOnce();
  expect(saveSnapshot).toHaveBeenCalledWith(expect.objectContaining({ ownerUid: user.uid, snapshot: finished }));
  expect(isPendingWorkoutSaveMemoryOnly(user.uid, finished.clientWorkoutId)).toBe(true);
  expect(setSaveError).not.toHaveBeenCalledWith(ko.workout_local_save_failed);
});
