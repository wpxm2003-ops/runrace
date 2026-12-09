// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { User } from "firebase/auth";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ko } from "@/lib/i18n/locales/ko";

const mocks = vi.hoisted(() => ({
  uploadImage: vi.fn(),
  exitApp: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/app", () => ({ App: { exitApp: mocks.exitApp } }));
vi.mock("@/lib/i18n", () => ({ useLocale: () => ({ t: ko, locale: "ko" }) }));
vi.mock("@/lib/UnitContext", () => ({ useUnit: () => ({ unit: "km" }) }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/storyCard", () => ({ captureCardBlob: vi.fn(), saveBlobLocally: vi.fn() }));
vi.mock("@/lib/api", () => ({
  uploadImage: mocks.uploadImage,
  updateWorkoutImage: vi.fn(async () => {}),
  patchWorkoutDetailImage: vi.fn(),
  mapErrorMessage: () => "error",
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { WorkoutPhotoEditor } from "@/app/workouts/_components/PhotoStatsCard";
import { handleNativeBack, nativeNavigate, registerPush } from "@/lib/nativeNav";

const push = vi.fn();
registerPush(push);

beforeAll(() => {
  // jsdom에는 ResizeObserver가 없다 — 미리보기 크기 측정만 하므로 빈 구현으로 둔다.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  mocks.uploadImage.mockReset();
  mocks.exitApp.mockReset();
  nativeNavigate("/workouts/1");
  push.mockReset();
});

afterEach(() => cleanup());

function renderEditor(onClose: () => void) {
  return render(
    <WorkoutPhotoEditor
      file={new File(["x"], "a.jpg", { type: "image/jpeg" })}
      dataUrl="data:image/jpeg;base64,AA=="
      imageWidth={1080}
      imageHeight={1350}
      workoutId={1}
      user={{ uid: "u1" } as User}
      workout={{ distanceM: 5000, durationSec: 1800, workoutType: "GPS", path: [] }}
      onUploaded={vi.fn()}
      onClose={onClose}
    />,
  );
}

describe("운동 사진 에디터 — 앱 백버튼", () => {
  it("올리는 중엔 백을 몇 번 눌러도 닫히거나 화면이 떠나지 않고, 끝나면 다시 닫힌다", async () => {
    let fail!: (e: Error) => void;
    mocks.uploadImage.mockReturnValue(new Promise((_res, rej) => (fail = rej)));
    const onClose = vi.fn();
    renderEditor(onClose);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: ko.photo_save_btn }));
    });
    expect(mocks.uploadImage).toHaveBeenCalled();

    for (let i = 0; i < 3; i++) handleNativeBack(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(mocks.exitApp).not.toHaveBeenCalled();

    await act(async () => fail(new Error("network")));
    handleNativeBack(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });
});
