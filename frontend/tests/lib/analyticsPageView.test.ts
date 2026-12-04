// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const ga = vi.hoisted(() => ({
  logEvent: vi.fn(),
  setDefaultEventParameters: vi.fn(),
}));

vi.mock("firebase/analytics", () => ({
  isSupported: async () => true,
  initializeAnalytics: () => ({}),
  getAnalytics: () => ({}),
  setUserProperties: vi.fn(),
  logEvent: ga.logEvent,
  setDefaultEventParameters: ga.setDefaultEventParameters,
}));
vi.mock("@/lib/firebase", () => ({ firebaseApp: {} }));

async function freshAnalytics() {
  vi.resetModules();
  return await import("@/lib/analytics");
}

function pageViews() {
  return ga.logEvent.mock.calls.filter(([, name]) => name === "page_view").map(([, , params]) => params);
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID", "G-TEST");
  ga.logEvent.mockClear();
  ga.setDefaultEventParameters.mockClear();
});

describe("trackPageView", () => {
  it("서로 다른 두 기록 상세로 연속 이동하면 page_view가 2건이고, 주소는 정제돼 있다", async () => {
    const { trackPageView } = await freshAnalytics();

    await trackPageView("https://runrace.co.kr/workouts/1", "");
    await trackPageView("https://runrace.co.kr/workouts/2", "");

    expect(pageViews()).toEqual([
      { page_location: "https://runrace.co.kr/workouts/_", page_referrer: "" },
      { page_location: "https://runrace.co.kr/workouts/_", page_referrer: "https://runrace.co.kr/workouts/_" },
    ]);
  });

  it("React가 같은 경로로 effect를 다시 실행해도(동시 호출 포함) 한 건만 보낸다", async () => {
    const { trackPageView } = await freshAnalytics();

    await Promise.all([
      trackPageView("https://runrace.co.kr/records", ""),
      trackPageView("https://runrace.co.kr/records", ""),
    ]);
    await trackPageView("https://runrace.co.kr/records", "");

    expect(pageViews()).toHaveLength(1);
  });

  it("같은 경로에서 UTM만 바뀌면 새 page_view로 보지 않는다", async () => {
    const { trackPageView } = await freshAnalytics();

    await trackPageView("https://runrace.co.kr/?utm_source=blind", "");
    await trackPageView("https://runrace.co.kr/?utm_source=geeknews", "");

    expect(pageViews()).toEqual([{ page_location: "https://runrace.co.kr/?utm_source=blind", page_referrer: "" }]);
  });

  it("첫 화면의 referrer도 정제한다", async () => {
    const { trackPageView } = await freshAnalytics();

    await trackPageView("https://runrace.co.kr/login?return=%2Fworkouts%2F9", "https://runrace.co.kr/workouts/9#x");

    expect(pageViews()).toEqual([
      { page_location: "https://runrace.co.kr/login", page_referrer: "https://runrace.co.kr/workouts/_" },
    ]);
  });
});
