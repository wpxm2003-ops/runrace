// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkoutImportResponse } from "@/lib/api/types";
import { ko } from "@/lib/i18n/locales/ko";

const mocks = vi.hoisted(() => ({
  importWorkouts: vi.fn(),
  exitApp: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/app", () => ({ App: { exitApp: mocks.exitApp } }));
vi.mock("@/lib/i18n", () => ({ useLocale: () => ({ t: ko, locale: "ko" }) }));
vi.mock("@/lib/UnitContext", () => ({ useUnit: () => ({ unit: "km" }) }));
vi.mock("@/lib/api", () => ({ importWorkouts: mocks.importWorkouts }));
vi.mock("@/lib/api/workoutHooks", () => ({ invalidateWorkoutLists: vi.fn() }));
vi.mock("@/app/_components/healthConnect/loadImportRows", () => ({ loadImportRows: vi.fn() }));
const toastMock = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: toastMock.error }) }));

import { HealthConnectImportSheet } from "@/app/_components/healthConnect/HealthConnectImportSheet";
import { getDismissed, getLastSyncedAt, importKey, type ImportRow } from "@/lib/healthConnectImport";
import { handleNativeBack, nativeNavigate, pushBackInterceptor, registerPush } from "@/lib/nativeNav";

const user = { uid: "u1" } as User;

function row(id: string): ImportRow {
  return {
    key: importKey("com.app", id),
    status: "new",
    session: {
      id,
      packageName: "com.app",
      appLabel: "App",
      exerciseType: 56,
      treadmill: false,
      title: null,
      startTime: "2026-12-01T00:00:00Z",
      endTime: "2026-12-01T00:30:00Z",
      startZoneOffsetSeconds: 32400,
      durationSec: 1800,
      distanceM: 5000,
    } as ImportRow["session"],
    item: {
      externalId: id,
      externalApp: "com.app",
      startedAt: "2026-12-01T00:00:00Z",
      startedAtLocal: "2026-12-01T09:00:00",
      endedAt: "2026-12-01T00:30:00Z",
      durationSec: 1800,
      distanceM: 5000,
      calories: null,
    },
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const push = vi.fn();
registerPush(push);

beforeEach(() => {
  mocks.importWorkouts.mockReset();
  mocks.exitApp.mockReset();
  push.mockReset();
  localStorage.clear();
  // 뒤로가기가 시트를 지나치면 돌아갈 이전 화면을 하나 쌓아 둔다.
  nativeNavigate("/workout");
  push.mockReset();
});

afterEach(() => cleanup());

describe("백 인터셉터", () => {
  it("최상위 인터셉터가 해제될 때까지 매번 받고, 아래 것은 그동안 불리지 않는다", () => {
    const lower = vi.fn();
    const top = vi.fn();
    const releaseLower = pushBackInterceptor(lower);
    const releaseTop = pushBackInterceptor(top);

    handleNativeBack(false);
    handleNativeBack(false);
    expect(top).toHaveBeenCalledTimes(2);
    expect(lower).not.toHaveBeenCalled();

    releaseTop();
    handleNativeBack(false);
    handleNativeBack(false);
    expect(lower).toHaveBeenCalledTimes(2);
    expect(top).toHaveBeenCalledTimes(2);
    expect(push).not.toHaveBeenCalled();

    releaseLower();
    releaseLower(); // 두 번 해제해도 안전
    handleNativeBack(false);
    expect(push).toHaveBeenCalledWith("/", expect.anything());
  });

  it("같은 함수를 두 번 등록해도 각각 따로 해제된다", () => {
    const fn = vi.fn();
    const releaseA = pushBackInterceptor(fn);
    const releaseB = pushBackInterceptor(fn);
    releaseB();
    handleNativeBack(false);
    expect(fn).toHaveBeenCalledTimes(1);
    releaseA();
    handleNativeBack(false);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/", expect.anything());
  });
});

describe("Health Connect 가져오기 시트 — 가져오는 중 뒤로가기", () => {
  it("저장 직전 생긴 충돌을 남겨 두고 사용자가 처리할 때만 동기화 기준을 옮긴다", async () => {
    const onClose = vi.fn();
    const onRowsChanged = vi.fn();
    const a = row("a");
    mocks.importWorkouts
      .mockResolvedValueOnce({
        imported: [{ externalApp: "com.app", externalId: "b", recordId: 2 }],
        skipped: [],
        conflicts: [{
          externalApp: "com.app",
          externalId: "a",
          reason: "TIME_OVERLAP",
          conflictWith: [{
            recordId: 1,
            workoutType: "GPS",
            startedAt: a.item.startedAt,
            endedAt: a.item.endedAt,
            distanceM: 5000,
          }],
        }],
        achievements: [],
      })
      .mockResolvedValueOnce({
        imported: [{ externalApp: "com.app", externalId: "a", recordId: 3 }],
        skipped: [],
        conflicts: [],
        achievements: [],
      });

    render(
      <HealthConnectImportSheet
        user={user}
        start={new Date()}
        initialRows={[a, row("b")]}
        onClose={onClose}
        onRowsChanged={onRowsChanged}
      />,
    );
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: ko.hc_import_btn(2) })); });

    expect(onClose).not.toHaveBeenCalled();
    expect(getLastSyncedAt(user.uid)).toBeNull();
    expect(onRowsChanged).toHaveBeenCalledWith([expect.objectContaining({ key: a.key, status: "conflict" })]);
    fireEvent.click(screen.getByRole("radio", { name: ko.hc_conflict_replace }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: ko.hc_import_btn(1) })); });

    expect(mocks.importWorkouts).toHaveBeenLastCalledWith([{ ...a.item, replaceWorkoutIds: [1] }], user);
    expect(getLastSyncedAt(user.uid)).not.toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("서버가 값이 잘못됐다고 거부한 기록은 다시 묻지 않고, 오류 없이 시트를 닫는다", async () => {
    const onClose = vi.fn();
    const bad = row("bad");
    mocks.importWorkouts.mockResolvedValueOnce({
      imported: [{ externalApp: "com.app", externalId: "ok", recordId: 4 }],
      skipped: [{ externalApp: "com.app", externalId: "bad", reason: "INVALID_PACE" }],
      conflicts: [],
      achievements: [],
    });

    render(
      <HealthConnectImportSheet user={user} start={new Date()} initialRows={[row("ok"), bad]} onClose={onClose} />,
    );
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: ko.hc_import_btn(2) })); });

    expect(getDismissed(user.uid).has(bad.key)).toBe(true);
    expect(getLastSyncedAt(user.uid)).not.toBeNull();
    expect(toastMock.error).toHaveBeenCalledWith(ko.hc_import_rejected(1));
    expect(screen.queryByText(ko.hc_import_failed)).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("가져오는 동안엔 백을 몇 번 눌러도 시트가 닫히거나 화면이 떠나지 않는다", async () => {
    const pending = deferred<WorkoutImportResponse>();
    mocks.importWorkouts.mockReturnValue(pending.promise);
    const onClose = vi.fn();

    render(<HealthConnectImportSheet user={user} start={new Date()} initialRows={[row("a")]} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: ko.hc_import_btn(1) }));
    expect(screen.getByRole("button", { name: ko.hc_importing(0, 1) })).toBeTruthy();

    for (let i = 0; i < 3; i++) handleNativeBack(true);

    expect(onClose).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(mocks.exitApp).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve({
        imported: [{ externalApp: "com.app", externalId: "a", recordId: 1 }],
        skipped: [],
        conflicts: [],
        achievements: [],
      });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("가져오기가 끝나면(실패 포함) 백은 다시 시트를 닫는다", async () => {
    mocks.importWorkouts.mockRejectedValue(new Error("network"));
    const onClose = vi.fn();

    render(<HealthConnectImportSheet user={user} start={new Date()} initialRows={[row("a")]} onClose={onClose} />);
    handleNativeBack(true); // 가져오기 전: 바로 닫힌다
    expect(onClose).toHaveBeenCalledTimes(1);
    cleanup();

    const onClose2 = vi.fn();
    render(<HealthConnectImportSheet user={user} start={new Date()} initialRows={[row("a")]} onClose={onClose2} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: ko.hc_import_btn(1) }));
    });
    expect(screen.getByText(ko.hc_import_failed)).toBeTruthy();

    handleNativeBack(true);
    expect(onClose2).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });
});
