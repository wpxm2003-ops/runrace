import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  native: true,
  platform: "android",
  available: true,
  plugin: {
    getStatus: vi.fn(),
    checkHealthPermissions: vi.fn(),
    requestHealthPermissions: vi.fn(),
    revokeHealthPermissions: vi.fn(),
    openInstall: vi.fn(),
    openSettings: vi.fn(),
    readRunningSessions: vi.fn(),
    requestExerciseRoute: vi.fn(),
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => mocks.platform,
    isPluginAvailable: (name: string) => mocks.available && name === "HealthConnect",
  },
  registerPlugin: () => mocks.plugin,
}));

import {
  getHealthConnectStatus,
  requestExerciseRoute,
  supportsExerciseRouteImport,
  readRunningSessions,
  requestHealthConnectPermissions,
} from "@/lib/healthConnect";
import type { HealthConnectSession } from "@/lib/healthConnect";

beforeEach(() => {
  vi.stubGlobal("window", {});
  mocks.native = true;
  mocks.platform = "android";
  mocks.available = true;
  Object.values(mocks.plugin).forEach((fn) => fn.mockReset());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getHealthConnectStatus", () => {
  it("웹·iOS에서는 숨기도록 web을 돌려주고 플러그인을 부르지 않는다", async () => {
    mocks.native = false;
    await expect(getHealthConnectStatus()).resolves.toBe("web");
    mocks.native = true;
    mocks.platform = "ios";
    await expect(getHealthConnectStatus()).resolves.toBe("web");
    expect(mocks.plugin.getStatus).not.toHaveBeenCalled();
  });

  it("플러그인이 없는 기존 APK는 앱 업데이트 안내로", async () => {
    mocks.available = false;
    await expect(getHealthConnectStatus()).resolves.toBe("plugin_missing");
  });

  it("네이티브가 알려 준 상태를 그대로, 실패하면 unsupported", async () => {
    mocks.plugin.getStatus.mockResolvedValue({ status: "not_installed", sdkInt: 33 });
    await expect(getHealthConnectStatus()).resolves.toBe("not_installed");
    mocks.plugin.getStatus.mockRejectedValue(new Error("boom"));
    await expect(getHealthConnectStatus()).resolves.toBe("unsupported");
  });
});

describe("권한·읽기", () => {
  it("권한 요청이 실패해도 현재 허용 상태를 돌려준다", async () => {
    mocks.plugin.requestHealthPermissions.mockRejectedValue(new Error("cancelled"));
    mocks.plugin.checkHealthPermissions.mockResolvedValue({
      exercise: true, distance: false, calories: false, all: false,
    });
    await expect(requestHealthConnectPermissions()).resolves.toMatchObject({ exercise: true, distance: false });
  });

  it("읽기 구간을 ISO로 넘긴다", async () => {
    mocks.plugin.readRunningSessions.mockResolvedValue({ sessions: [] });
    await readRunningSessions(new Date("2026-11-04T00:00:00Z"), new Date("2026-12-04T00:00:00Z"));
    expect(mocks.plugin.readRunningSessions).toHaveBeenCalledWith({
      startTime: "2026-11-04T00:00:00.000Z",
      endTime: "2026-12-04T00:00:00.000Z",
    });
  });

  it("requests only the selected route and preserves the distance-only flow on denial or older apps", async () => {
    const session = { id: "one", packageName: "com.fixture.app",
      startTime: "2026-10-25T12:00:00Z", endTime: "2026-10-25T12:15:00Z" } as HealthConnectSession;
    mocks.plugin.getStatus.mockResolvedValue({ status: "available" });
    await expect(supportsExerciseRouteImport()).resolves.toBe(false);
    expect(mocks.plugin.requestExerciseRoute).not.toHaveBeenCalled();
    mocks.plugin.getStatus.mockResolvedValue({ status: "available", exerciseRouteImport: true });
    await expect(supportsExerciseRouteImport()).resolves.toBe(true);
    mocks.plugin.requestExerciseRoute.mockRejectedValueOnce(new Error("permission_denied"))
      .mockResolvedValueOnce({}).mockResolvedValueOnce({ path: [
        { lat: 37, lng: 127, t: 0, altitude: 123 }, { lat: 37.0005, lng: 127, t: 9000 },
      ] });
    await expect(requestExerciseRoute(session)).resolves.toBeNull();
    await expect(requestExerciseRoute(session)).resolves.toBeNull();
    await expect(requestExerciseRoute(session)).resolves.toEqual([
      { lat: 37, lng: 127, t: 0 }, { lat: 37.0005, lng: 127, t: 9000 },
    ]);
    expect(mocks.plugin.requestExerciseRoute).toHaveBeenLastCalledWith(session);
    expect(mocks.plugin.requestHealthPermissions).not.toHaveBeenCalled();
  });
});
