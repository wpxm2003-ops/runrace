// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import type { User } from "firebase/auth";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWorkoutSave } from "@/app/workout/_components/useWorkoutSave";
import { ko } from "@/lib/i18n/locales/ko";
import { ApiError } from "@/lib/api/apiError";
import {
  clearPendingWorkoutSave,
  loadPendingWorkoutSaves,
  savePendingWorkoutSave,
  type PendingWorkoutSave,
} from "@/lib/workoutPendingSave";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  log: vi.fn(),
  navigate: vi.fn(),
  report: vi.fn(),
  toast: vi.fn(),
  receiveBadges: vi.fn(),
  acknowledgeBadges: vi.fn(),
}));
vi.mock("@/lib/api/workouts", () => ({ createWorkout: mocks.create }));
vi.mock("@/lib/api/personalRunning", async (original) => ({
  ...await original<typeof import("@/lib/api/personalRunning")>(),
  claimRunBadges: mocks.receiveBadges,
  acknowledgeRunBadges: mocks.acknowledgeBadges,
}));
vi.mock("@/lib/api/training", () => ({ logNsmSession: mocks.log }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), distanceBucket: vi.fn() }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: mocks.navigate }));
vi.mock("@/lib/api/errors", () => ({ reportClientError: mocks.report }));
vi.mock("sonner", () => ({ toast: { error: mocks.toast } }));

const user = { uid: "runner" } as User;
const pending: PendingWorkoutSave = {
  ownerUid: user.uid,
  snapshot: {
    clientWorkoutId: "workout-a",
    startedAt: "2026-12-06T08:00:00Z",
    startedAtLocal: "2026-12-06T17:00:00",
    endedAt: "2026-12-06T08:30:00Z",
    durationSec: 1800,
    distanceM: 5500,
    calories: 310,
    avgPaceSecPerKm: 327,
    path: [{ lat: 37.5, lng: 127, t: 0 }],
  },
  nsmLog: {
    workoutId: null, day: 0, kind: "SHORT", targetPaceSec: 300,
    repsPlanned: 6, repsDone: 6, completed: true,
  },
  ghostWorkoutId: null,
  ghostResult: null,
  ghostLabel: null,
  showNsmCta: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.receiveBadges.mockResolvedValue([]);
  mocks.acknowledgeBadges.mockResolvedValue(undefined);
  localStorage.clear();
});
afterEach(cleanup);

it("restores a failed training log without posting the workout again", async () => {
  const setSaveError = vi.fn();
  const props = {
    user,
    t: ko,
    unit: "km" as const,
    currentUserUidRef: { current: user.uid },
    setSaveError,
    setSaving: vi.fn(),
    onPendingChange: vi.fn(),
    setCelebration: vi.fn(),
  };
  mocks.create.mockResolvedValue({ id: 10, personalBest: null, achievements: [] });
  mocks.log.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(undefined);
  savePendingWorkoutSave(pending);

  const first = renderHook(() => useWorkoutSave(props));
  await act(() => first.result.current(pending));
  expect(setSaveError).toHaveBeenLastCalledWith(ko.workout_nsm_save_failed);
  expect(mocks.navigate).not.toHaveBeenCalled();
  first.unmount();

  const [restored] = loadPendingWorkoutSaves(user.uid);
  expect(restored.savedWorkout?.id).toBe(10);
  const retry = renderHook(() => useWorkoutSave(props));
  await act(() => retry.result.current(restored));

  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(mocks.log).toHaveBeenCalledTimes(2);
  expect(mocks.log).toHaveBeenLastCalledWith(expect.objectContaining({ workoutId: 10 }), user, expect.any(AbortSignal));
  expect(loadPendingWorkoutSaves(user.uid)).toEqual([]);
  expect(props.setCelebration).toHaveBeenCalledWith(expect.objectContaining({ recordId: 10, personalRun: true }));
});

function saveProps(setSaveError = vi.fn()) {
  return {
    user,
    t: ko,
    unit: "km" as const,
    currentUserUidRef: { current: user.uid },
    setSaveError,
    setSaving: vi.fn(),
    onPendingChange: vi.fn(),
    setCelebration: vi.fn(),
  };
}

it("NSM 기록이 거부되면(그 사이 운동 삭제 등) 대기열을 비우고 넘어간다 — 재시도해도 같은 결과다", async () => {
  const setSaveError = vi.fn();
  mocks.create.mockResolvedValue({ id: 11, personalBest: null, achievements: [] });
  mocks.log.mockRejectedValue(new ApiError(404, 'API 404: {"error":"workout_not_found"}'));
  savePendingWorkoutSave(pending);

  const hook = renderHook(() => useWorkoutSave(saveProps(setSaveError)));
  await act(() => hook.result.current(pending));

  expect(loadPendingWorkoutSaves(user.uid)).toEqual([]);
  expect(setSaveError).not.toHaveBeenCalledWith(ko.workout_nsm_save_failed);
  expect(mocks.toast).toHaveBeenCalledWith(ko.workout_nsm_save_rejected);
  expect(mocks.navigate).toHaveBeenCalledWith("/records");
});

it("clears a permanent NSM validation rejection and shows completion for the saved workout", async () => {
  const savedPending = { ...pending, savedWorkout: { id: 12, personalBest: null, achievements: [] } };
  mocks.log.mockRejectedValue(new ApiError(400, 'API 400: {"error":"invalid_session_completion"}'));
  savePendingWorkoutSave(savedPending);
  const props = saveProps();
  const hook = renderHook(() => useWorkoutSave(props));
  await act(() => hook.result.current(savedPending));

  expect(loadPendingWorkoutSaves(user.uid)).toEqual([]);
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.toast).toHaveBeenCalledWith(ko.workout_nsm_save_rejected);
  expect(props.setCelebration).toHaveBeenCalledWith(expect.objectContaining({ recordId: 12, personalRun: true }));
});

it("서버 저장도 실패했는데 기기에도 사본이 없으면 앱을 닫기 전에 재시도하라고 알린다", async () => {
  const setSaveError = vi.fn();
  const noNsm = { ...pending, nsmLog: null };
  mocks.create.mockRejectedValue(new ApiError(401, "API 401: expired"));
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  savePendingWorkoutSave(noNsm);
  blocked.mockRestore();

  const hook = renderHook(() => useWorkoutSave(saveProps(setSaveError)));
  await act(() => hook.result.current(noNsm));

  expect(setSaveError).toHaveBeenLastCalledWith(ko.workout_local_save_failed);
  expect(loadPendingWorkoutSaves(user.uid)).toEqual([noNsm]);
  clearPendingWorkoutSave(user.uid, noNsm.snapshot.clientWorkoutId);
});

it("서버가 기록 자체를 거부하면 재시도 대신 지우라고 안내하고, 원인을 오류 로그로 남긴다", async () => {
  const setSaveError = vi.fn();
  const noNsm = { ...pending, nsmLog: null };
  mocks.create.mockRejectedValue(new ApiError(400, 'API 400: {"error":"path_too_sparse"}'));
  savePendingWorkoutSave(noNsm);

  const hook = renderHook(() => useWorkoutSave(saveProps(setSaveError)));
  await act(() => hook.result.current(noNsm));

  expect(mocks.create).toHaveBeenCalledOnce();
  expect(setSaveError).toHaveBeenLastCalledWith(ko.workout_save_rejected);
  expect(mocks.report).toHaveBeenCalledWith({ kind: "workout_save_rejected", message: "path_too_sparse" });
  // 지우는 건 사용자가 고른다 — 거부됐다고 몰래 버리지 않는다.
  expect(loadPendingWorkoutSaves(user.uid)).toEqual([noNsm]);
  clearPendingWorkoutSave(user.uid, noNsm.snapshot.clientWorkoutId);
});
