// @vitest-environment jsdom
import { useEffect } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ exitApp: vi.fn() }));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor/app", () => ({ App: { exitApp: mocks.exitApp } }));

import { ConfirmProvider, useAlert, useConfirm } from "@/app/_components/ConfirmProvider";
import { handleNativeBack, nativeNavigate, registerPush } from "@/lib/nativeNav";

const push = vi.fn();
registerPush(push);

let confirmFn: ReturnType<typeof useConfirm>;
let alertFn: ReturnType<typeof useAlert>;
function Probe() {
  const confirm = useConfirm();
  const alert = useAlert();
  // 렌더 중에 모듈 변수에 쓰지 않는다(react-hooks/globals) — 커밋 뒤 이펙트에서 넘긴다.
  useEffect(() => {
    confirmFn = confirm;
    alertFn = alert;
  });
  return null;
}

beforeEach(() => {
  mocks.exitApp.mockReset();
  nativeNavigate("/my");
  push.mockReset();
});

afterEach(() => cleanup());

describe("컨펌 — 앱 백버튼", () => {
  it("떠 있는 컨펌은 백으로 취소되고(false) 아래 화면은 이동하지 않는다", async () => {
    const { queryByRole } = render(
      <ConfirmProvider>
        <Probe />
      </ConfirmProvider>,
    );
    let result!: Promise<boolean>;
    act(() => {
      result = confirmFn({ message: "지울까요?" });
    });
    expect(queryByRole("alertdialog")).toBeTruthy();

    act(() => handleNativeBack(true));
    await expect(result).resolves.toBe(false);
    expect(queryByRole("alertdialog")).toBeNull();
    expect(push).not.toHaveBeenCalled();

    // 닫힌 뒤의 백은 다시 화면 이동으로 간다.
    handleNativeBack(true);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("알림도 백으로 닫힌다", async () => {
    render(
      <ConfirmProvider>
        <Probe />
      </ConfirmProvider>,
    );
    let result!: Promise<void>;
    act(() => {
      result = alertFn({ message: "안내" });
    });
    act(() => handleNativeBack(true));
    await expect(result).resolves.toBeUndefined();
    expect(push).not.toHaveBeenCalled();
  });
});
