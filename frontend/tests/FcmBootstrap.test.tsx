// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import { ko } from "@/lib/i18n/locales/ko";

const mocks = vi.hoisted(() => ({
  user: null as { uid: string } | null,
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getToken: vi.fn(),
  registerDeviceToken: vi.fn(),
  setNotificationSetting: vi.fn(),
  tokenListeners: [] as Array<(event: { token: string }) => void>,
  appListeners: [] as Array<(event: { isActive: boolean }) => void>,
  markReady: vi.fn(),
  getCurrentPosition: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
}));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: vi.fn(async (_event: string, listener: (event: { isActive: boolean }) => void) => {
      mocks.appListeners.push(listener);
      return { remove: vi.fn() };
    }),
  },
}));
vi.mock("@capacitor-firebase/messaging", () => ({
  FirebaseMessaging: {
    checkPermissions: mocks.checkPermissions,
    requestPermissions: mocks.requestPermissions,
    getToken: mocks.getToken,
    addListener: vi.fn(async (event: string, listener: (event: { token: string }) => void) => {
      if (event === "tokenReceived") mocks.tokenListeners.push(listener);
      return { remove: vi.fn() };
    }),
    removeAllListeners: vi.fn(async () => {}),
  },
}));
vi.mock("@/lib/AuthProvider", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("@/lib/api/push", () => ({
  registerDeviceToken: mocks.registerDeviceToken,
  setNotificationSetting: mocks.setNotificationSetting,
}));
vi.mock("@/lib/api", () => ({ reportClientError: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/nativePermissions", () => ({ markNativePermissionsReady: mocks.markReady }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn(), pushBackInterceptor: () => () => {} }));
vi.mock("@/lib/i18n", () => ({ useLocale: () => ({ t: ko, locale: "ko" }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

import { FcmBootstrap } from "@/app/_components/FcmBootstrap";
import { onPushTokenRegistered, requestPushTokenSync } from "@/lib/pushPermission";
import { requestPushNotifications } from "@/lib/requestPushNotifications";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function flush(ms: number) {
  await act(async () => {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(0);
  });
}

// 컴포넌트는 플러그인을 동적 import한다. 첫 로드는 가짜 타이머로 진행되지 않으므로 미리 불러 둔다
// (안 그러면 "권한을 요청하지 않음" 단언이 import가 덜 끝나서 통과해 버릴 수 있다).
beforeAll(async () => {
  await import("@capacitor-firebase/messaging");
  await import("@capacitor/app");
});

beforeEach(() => {
  vi.useFakeTimers();
  mocks.user = { uid: "runner" };
  mocks.tokenListeners = [];
  mocks.appListeners = [];
  for (const fn of [
    mocks.checkPermissions,
    mocks.requestPermissions,
    mocks.getToken,
    mocks.registerDeviceToken,
    mocks.setNotificationSetting,
    mocks.markReady,
    mocks.getCurrentPosition,
  ]) {
    fn.mockReset();
  }
  mocks.getCurrentPosition.mockImplementation((ok: () => void) => ok());
  Object.defineProperty(navigator, "geolocation", {
    value: { getCurrentPosition: mocks.getCurrentPosition },
    configurable: true,
  });
  mocks.getToken.mockResolvedValue({ token: "device-token" });
  mocks.registerDeviceToken.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FcmBootstrap first launch", () => {
  it("asks for location only — never the notification permission", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "prompt" });
    render(<FcmBootstrap />);
    await flush(10_000);
    expect(mocks.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(mocks.markReady).toHaveBeenCalled();
    // 토큰 동기화는 실제로 돌았고(권한 확인), 확인만 하고 끝났다.
    expect(mocks.checkPermissions).toHaveBeenCalled();
    expect(mocks.requestPermissions).not.toHaveBeenCalled();
    expect(mocks.getToken).not.toHaveBeenCalled();
    expect(mocks.registerDeviceToken).not.toHaveBeenCalled();
  });

  it("still registers the token at login when notifications are already allowed", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
    render(<FcmBootstrap />);
    await flush(2000);
    expect(mocks.requestPermissions).not.toHaveBeenCalled();
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    expect(mocks.registerDeviceToken).toHaveBeenCalledWith(mocks.user, "device-token", "android");
  });

  it("registers right after the user allows notifications later", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "prompt" });
    const onRegistered = vi.fn();
    const release = onPushTokenRegistered(onRegistered);
    render(<FcmBootstrap />);
    await flush(2000);
    expect(mocks.registerDeviceToken).not.toHaveBeenCalled();

    // 사전 설명 시트·설정 토글에서 허용한 직후
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
    let synced: string | undefined;
    await act(async () => {
      synced = await requestPushTokenSync("runner", "granted");
    });
    expect(synced).toBe("registered");
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    expect(onRegistered).toHaveBeenCalledTimes(1);

    // 이미 등록된 토큰이면 다시 보내지 않고 등록됨으로 답한다.
    await act(async () => {
      synced = await requestPushTokenSync("runner", "granted");
    });
    expect(synced).toBe("registered");
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    release();
  });

  it("re-registers the same device token for a newly signed-in account", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
    const { rerender } = render(<FcmBootstrap />);
    await flush(2000);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    expect(mocks.setNotificationSetting).not.toHaveBeenCalled();

    mocks.user = { uid: "another-runner" };
    rerender(<FcmBootstrap />);
    await flush(2000);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(2);
    expect(mocks.registerDeviceToken).toHaveBeenLastCalledWith(
      { uid: "another-runner" } as User,
      "device-token",
      "android",
    );
  });

  it("honors an explicit opt-in even when the token is already registered", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
    render(<FcmBootstrap />);
    await flush(2000);

    await act(async () => {
      await expect(requestPushTokenSync("runner", "granted", true)).resolves.toBe("registered");
    });

    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    expect(mocks.setNotificationSetting).toHaveBeenCalledWith(mocks.user, true, false);
  });

  it("shares one OS prompt, registration and opt-in across simultaneous entry points", async () => {
    const registration = deferred();
    const allowed = deferred();
    mocks.checkPermissions.mockResolvedValue({ receive: "prompt" });
    mocks.requestPermissions.mockImplementation(async () => {
      await allowed.promise;
      mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
      return { receive: "granted" };
    });
    mocks.registerDeviceToken.mockReturnValue(registration.promise);
    render(<FcmBootstrap />);

    const guide = requestPushNotifications("runner");
    const toggle = requestPushNotifications("runner");
    await flush(500);
    expect(mocks.requestPermissions).toHaveBeenCalledTimes(1);

    allowed.resolve();
    await flush(2000);
    expect(mocks.getToken).toHaveBeenCalledTimes(1);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    expect(mocks.setNotificationSetting).not.toHaveBeenCalled();
    registration.resolve();
    await act(async () => {
      await expect(guide).resolves.toMatchObject({ outcome: "granted", prompted: true });
      await expect(toggle).resolves.toMatchObject({ outcome: "granted", prompted: true });
    });
    expect(mocks.setNotificationSetting).toHaveBeenCalledTimes(1);
  });

  it("registers only the token when Android permission cannot be read", async () => {
    mocks.checkPermissions.mockRejectedValue(new Error("plugin unavailable"));
    render(<FcmBootstrap />);
    await act(async () => {
      await expect(requestPushNotifications("runner")).resolves.toEqual({
        outcome: "unknown", permission: "unknown", prompted: false,
      });
    });
    expect(mocks.requestPermissions).not.toHaveBeenCalled();
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    expect(mocks.setNotificationSetting).not.toHaveBeenCalled();
  });

  it("retries FCM acquisition and reports exhausted retries separately from a server failure", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
    mocks.getToken.mockRejectedValue(new Error("Play Services unavailable"));
    render(<FcmBootstrap />);
    const attempt = requestPushNotifications("runner");
    await flush(4000);
    await expect(attempt).resolves.toMatchObject({ outcome: "token_failed", permission: "granted" });
    expect(mocks.getToken).toHaveBeenCalledTimes(3);
    expect(mocks.registerDeviceToken).not.toHaveBeenCalled();

    mocks.getToken.mockResolvedValue({ token: "device-token" });
    mocks.registerDeviceToken.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await expect(requestPushNotifications("runner")).resolves.toMatchObject({ outcome: "network_failed" });
      await expect(requestPushNotifications("runner")).resolves.toMatchObject({ outcome: "granted" });
    });
    expect(mocks.getToken).toHaveBeenCalledTimes(4);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(2);
  });

  it("retries a failed preference write without posting the same token again", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
    mocks.setNotificationSetting.mockRejectedValueOnce(new Error("offline"));
    render(<FcmBootstrap />);
    await act(async () => {
      await expect(requestPushNotifications("runner")).resolves.toMatchObject({
        outcome: "network_failed", permission: "granted", prompted: false,
      });
      await expect(requestPushNotifications("runner")).resolves.toMatchObject({ outcome: "granted" });
    });
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    expect(mocks.setNotificationSetting).toHaveBeenCalledTimes(2);
  });

  it("waits for a previous account's in-flight POST and drops its pending opt-in", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
    const oldRegistration = deferred();
    mocks.registerDeviceToken.mockReturnValueOnce(oldRegistration.promise);
    const { rerender } = render(<FcmBootstrap />);
    const stale = requestPushNotifications("runner");
    await flush(0);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);
    mocks.user = { uid: "another-runner" };
    rerender(<FcmBootstrap />);
    const current = requestPushNotifications("another-runner");
    await flush(0);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(1);

    oldRegistration.resolve();
    await act(async () => {
      await expect(stale).resolves.toMatchObject({ outcome: "inactive" });
      await expect(current).resolves.toMatchObject({ outcome: "granted" });
    });
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(2);
    expect(mocks.registerDeviceToken).toHaveBeenLastCalledWith(mocks.user, "device-token", "android");
    expect(mocks.setNotificationSetting).toHaveBeenCalledExactlyOnceWith(mocks.user, true, false);
  });

  it("retries a rotated token on foreground and ignores an old account listener", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" });
    render(<FcmBootstrap />);
    await flush(2000);
    expect(mocks.tokenListeners).toHaveLength(1);
    const [onTokenReceived] = mocks.tokenListeners;
    mocks.registerDeviceToken.mockRejectedValueOnce(new Error("offline"));
    onTokenReceived({ token: "renewed-token" });
    await flush(0);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(2);
    mocks.appListeners[0]({ isActive: true });
    await flush(2000);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(3);
    expect(mocks.registerDeviceToken).toHaveBeenLastCalledWith(mocks.user, "renewed-token", "android");
    expect(mocks.getToken).toHaveBeenCalledTimes(1);

    cleanup();
    onTokenReceived({ token: "stale-token" });
    await flush(0);
    expect(mocks.registerDeviceToken).toHaveBeenCalledTimes(3);
  });

  it("reports no sync when logged out", async () => {
    mocks.user = null;
    render(<FcmBootstrap />);
    await expect(requestPushTokenSync("runner", "granted")).resolves.toBe("inactive");
  });
});
