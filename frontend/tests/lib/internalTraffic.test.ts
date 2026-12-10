// @vitest-environment jsdom
import type { User } from "firebase/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ga = vi.hoisted(() => ({
  initializeAnalytics: vi.fn<(app: unknown, options: { config: Record<string, unknown> }) => object>(() => ({})),
  setDefaultEventParameters: vi.fn(),
}));
const apiFetch = vi.hoisted(() => vi.fn());

vi.mock("firebase/analytics", () => ({
  isSupported: async () => true,
  initializeAnalytics: ga.initializeAnalytics,
  getAnalytics: () => ({}),
  setUserProperties: vi.fn(),
  logEvent: vi.fn(),
  setDefaultEventParameters: ga.setDefaultEventParameters,
}));
vi.mock("@/lib/firebase", () => ({ firebaseApp: {} }));
vi.mock("@/lib/api/client", () => ({ apiFetch }));

const user = (uid: string) => ({ uid }) as unknown as User;

async function fresh() {
  vi.resetModules();
  const analytics = await import("@/lib/analytics");
  const internal = await import("@/lib/internalTraffic");
  const { ApiError } = await import("@/lib/api/apiError");
  return { ...analytics, ...internal, ApiError };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID", "G-TEST");
  window.localStorage.clear();
  ga.initializeAnalytics.mockClear();
  ga.setDefaultEventParameters.mockClear();
  apiFetch.mockReset();
});

describe("GA4 내부 트래픽 표시", () => {
  it("내부로 표시된 기기는 초기화 config에 traffic_type=internal을 싣는다", async () => {
    window.localStorage.setItem("runrace_internal_traffic", "1");
    const { initAnalytics } = await fresh();

    await initAnalytics();

    expect(ga.initializeAnalytics.mock.calls[0][1].config).toMatchObject({ traffic_type: "internal" });
  });

  it("표시 안 된 기기는 traffic_type을 싣지 않는다", async () => {
    const { initAnalytics } = await fresh();

    await initAnalytics();

    expect(ga.initializeAnalytics.mock.calls[0][1].config).not.toHaveProperty("traffic_type");
  });

  it("운영자 계정이면 기기를 내부로 표시하고 지금 세션 이벤트에도 바로 붙인다", async () => {
    apiFetch.mockResolvedValue(undefined);
    const { detectInternalTraffic, internalTrafficState } = await fresh();

    await detectInternalTraffic(user("admin"));

    expect(apiFetch).toHaveBeenCalledWith("/api/admin/access", expect.objectContaining({ redirectOn401: false }));
    expect(internalTrafficState()).toBe("internal");
    expect(ga.setDefaultEventParameters).toHaveBeenCalledWith({ traffic_type: "internal" });
  });

  it("운영자가 아니면(403) 표시하지 않고, 같은 계정은 다시 묻지 않는다", async () => {
    const { detectInternalTraffic, internalTrafficState, ApiError } = await fresh();
    apiFetch.mockRejectedValue(new ApiError(403, "admin_access_required"));

    await detectInternalTraffic(user("member"));
    await detectInternalTraffic(user("member"));

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(internalTrafficState()).toBe("unknown");
  });

  it("다른 계정으로 바꾸면 그 계정은 다시 확인한다", async () => {
    const { detectInternalTraffic, internalTrafficState, ApiError } = await fresh();
    apiFetch.mockRejectedValueOnce(new ApiError(403, "admin_access_required")).mockResolvedValueOnce(undefined);

    await detectInternalTraffic(user("member"));
    await detectInternalTraffic(user("admin"));

    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(internalTrafficState()).toBe("internal");
  });

  it("네트워크 오류면 기록하지 않아 다음에 다시 묻는다", async () => {
    const { detectInternalTraffic, internalTrafficState } = await fresh();
    apiFetch.mockRejectedValue(new TypeError("Failed to fetch"));

    await detectInternalTraffic(user("admin"));
    await detectInternalTraffic(user("admin"));

    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(internalTrafficState()).toBe("unknown");
  });

  it("운영자가 표시를 끈 기기는 다시 판정해 켜지 않는다", async () => {
    const { detectInternalTraffic, optOutInternalTraffic, internalTrafficState } = await fresh();
    optOutInternalTraffic();

    await detectInternalTraffic(user("admin"));

    expect(apiFetch).not.toHaveBeenCalled();
    expect(internalTrafficState()).toBe("opted_out");
  });
});
