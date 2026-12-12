import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  native: true,
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
}));
// 실제 Capacitor 플러그인처럼 프록시로 둔다 — 모르는 속성(then 포함)도 "네이티브 호출" 함수가 된다.
// 플러그인을 async 함수에서 그대로 돌려주면 Promise가 then을 불러 영원히 멈추는데, 그 회귀를 잡는다.
vi.mock("@capacitor-firebase/messaging", () => ({
  FirebaseMessaging: new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === "checkPermissions") return mocks.checkPermissions;
        if (prop === "requestPermissions") return mocks.requestPermissions;
        return () =>
          Promise.reject(new Error(`"FirebaseMessaging.${String(prop)}()" is not implemented on android`));
      },
    },
  ),
}));

import {
  canRegisterPushToken,
  checkNotificationPermission,
  normalizeNotificationPermission,
  notifyPushTokenRegistered,
  onPushTokenRegistered,
  permissionResultLabel,
  requestNotificationPermission,
  requestPushTokenSync,
  setPushTokenSyncHandler,
} from "@/lib/pushPermission";

beforeEach(() => {
  mocks.native = true;
  mocks.checkPermissions.mockReset();
  mocks.requestPermissions.mockReset();
});

describe("normalizeNotificationPermission", () => {
  it("keeps granted and denied", () => {
    expect(normalizeNotificationPermission("granted")).toBe("granted");
    expect(normalizeNotificationPermission("denied")).toBe("denied");
  });

  it("treats a single Android 13 denial (rationale) as askable", () => {
    expect(normalizeNotificationPermission("prompt-with-rationale")).toBe("prompt");
    expect(normalizeNotificationPermission("prompt")).toBe("prompt");
    expect(normalizeNotificationPermission(undefined)).toBe("unknown");
  });

  it("reports OS denial and unreadable permission separately for analytics", () => {
    expect(permissionResultLabel("granted")).toBe("granted");
    expect(permissionResultLabel("prompt")).toBe("denied");
    expect(permissionResultLabel("denied")).toBe("denied");
    expect(permissionResultLabel("unknown")).toBe("unknown");
  });
});

describe("check / request", () => {
  it("checks without opening the OS dialog", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "prompt" });
    await expect(checkNotificationPermission()).resolves.toBe("prompt");
    expect(mocks.requestPermissions).not.toHaveBeenCalled();
  });

  it("requests and normalizes the answer", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "prompt" });
    mocks.requestPermissions.mockResolvedValue({ receive: "prompt-with-rationale" });
    await expect(requestNotificationPermission("prompt")).resolves.toBe("prompt");
    mocks.requestPermissions.mockResolvedValue({ receive: "granted" });
    await expect(requestNotificationPermission("prompt")).resolves.toBe("granted");
  });

  // Android 1.0.9~1.0.12 릴리스 빌드: R8이 Capacitor 권한 코드를 지워 확인이 빈 값으로 풀리고,
  // 요청은 OS 팝업 없이 영원히 멈춘다.
  it("reports unknown when the app cannot read the permission", async () => {
    mocks.checkPermissions.mockResolvedValue(undefined);
    await expect(checkNotificationPermission()).resolves.toBe("unknown");
    mocks.checkPermissions.mockResolvedValue({});
    await expect(checkNotificationPermission()).resolves.toBe("unknown");
  });

  it("never requests on a build that cannot read the permission (the request would hang)", async () => {
    mocks.checkPermissions.mockResolvedValue(undefined);
    mocks.requestPermissions.mockReturnValue(new Promise(() => {}));
    await expect(requestNotificationPermission("unknown")).resolves.toBe("unknown");
    expect(mocks.requestPermissions).not.toHaveBeenCalled();
  });

  it("registers the token when granted or unknown, not when the OS can still ask or refused", () => {
    expect(canRegisterPushToken("granted")).toBe(true);
    expect(canRegisterPushToken("unknown")).toBe(true);
    expect(canRegisterPushToken("prompt")).toBe(false);
    expect(canRegisterPushToken("denied")).toBe(false);
    expect(canRegisterPushToken("unsupported")).toBe(false);
  });

  it("is unsupported on the web and never touches the plugin", async () => {
    mocks.native = false;
    await expect(checkNotificationPermission()).resolves.toBe("unsupported");
    await expect(requestNotificationPermission("unsupported")).resolves.toBe("unsupported");
    expect(mocks.checkPermissions).not.toHaveBeenCalled();
    expect(mocks.requestPermissions).not.toHaveBeenCalled();
  });
});

describe("token sync bridge", () => {
  it("reports inactive when nobody can sync (logged out)", async () => {
    await expect(requestPushTokenSync("runner", "granted")).resolves.toBe("inactive");
  });

  it("calls the registered handler and reports its result", async () => {
    const release = setPushTokenSyncHandler("runner", async () => "registered");
    await expect(requestPushTokenSync("runner", "granted")).resolves.toBe("registered");
    release();
    await expect(requestPushTokenSync("runner", "granted")).resolves.toBe("inactive");
  });

  it("reports a token sync failure separately from inactivity", async () => {
    const release = setPushTokenSyncHandler("runner", async () => "token_failed");
    await expect(requestPushTokenSync("runner", "granted")).resolves.toBe("token_failed");
    release();
  });

  it("does not let a stale release remove a newer handler", async () => {
    const releaseOld = setPushTokenSyncHandler("runner", async () => "inactive");
    const releaseNew = setPushTokenSyncHandler("runner", async () => "registered");
    releaseOld();
    await expect(requestPushTokenSync("runner", "granted")).resolves.toBe("registered");
    releaseNew();
  });

  it("notifies registration listeners even if one throws", () => {
    const releaseBroken = onPushTokenRegistered(() => {
      throw new Error("boom");
    });
    const listener = vi.fn();
    const release = onPushTokenRegistered(listener);
    expect(() => notifyPushTokenRegistered()).not.toThrow();
    expect(listener).toHaveBeenCalledTimes(1);
    releaseBroken();
    release();
    notifyPushTokenRegistered();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
