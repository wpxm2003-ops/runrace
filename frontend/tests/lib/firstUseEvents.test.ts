// @vitest-environment jsdom
import type { User } from "firebase/auth";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { storeAccessToken } from "@/lib/accessToken";
import {
  clearFirstUseEvents, flushFirstUseEvents, handoffFirstUseSignup, setFirstUseConsent, trackFirstUse,
} from "@/lib/firstUseEvents";

vi.mock("@/lib/api/client", () => ({
  apiUrl: (path: string) => path,
  authGuard: () => () => {},
}));

const user = { uid: "synthetic-user" } as User;
const fetchStub = vi.fn<typeof fetch>();
const status = () => new Response(null, { status: 204 });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_FIRST_USE_ANALYTICS_ENABLED", "1");
  vi.stubGlobal("fetch", fetchStub);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  fetchStub.mockReset().mockResolvedValue(status());
  storeAccessToken("synthetic-jwt", user.uid);
});

afterEach(() => {
  clearFirstUseEvents();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("feature disabled, no choice, internal device and GPC all prevent collection", () => {
  trackFirstUse("GPS_START_TAP", { consent: null, user });
  trackFirstUse("GPS_START_TAP", { consent: false, user });
  trackFirstUse("GPS_START_TAP", { consent: true, internal: true, user });
  localStorage.setItem("runrace_internal_traffic", "1");
  trackFirstUse("GPS_START_TAP", { consent: true, user });
  localStorage.removeItem("runrace_internal_traffic");
  vi.stubGlobal("navigator", { globalPrivacyControl: true, onLine: true });
  trackFirstUse("GPS_START_TAP", { consent: true, user });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubEnv("NEXT_PUBLIC_FIRST_USE_ANALYTICS_ENABLED", "0");
  trackFirstUse("GPS_START_TAP", { consent: true, user });
  expect(fetchStub).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});

test("pre-signup choices are sent only after same-tab opt-in handoff", async () => {
  trackFirstUse("HOME_VIEW", { consent: true });
  trackFirstUse("ONBOARDING_GPS_TAP", { consent: true });
  trackFirstUse("ZERO_SAVE_TAP", { consent: true }); // Outside the pre-signup allowlist
  expect(fetchStub).not.toHaveBeenCalled();
  expect(await handoffFirstUseSignup({ consent: true, user, startedAt: Date.now() })).toBe(true);
  await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(2));
  const [, request] = fetchStub.mock.calls[1];
  const { events } = JSON.parse(String(request?.body));
  expect(events.map((row: { kind: string }) => row.kind)).toEqual(["HOME_VIEW", "ONBOARDING_GPS_TAP"]);
  expect(events.every((row: { at: number }) => row.at % 5 === 0)).toBe(true);
  expect(Object.keys(events[0]).sort()).toEqual(["at", "id", "kind"]);
  expect(String(request?.body)).not.toContain(user.uid);
  expect(String(request?.body)).not.toContain("synthetic-jwt");
  expect(request?.referrerPolicy).toBe("no-referrer");
  expect(sessionStorage.length).toBe(0);
});

test("offline and failed sends retry with the same event ID and do not block the action", async () => {
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const scope = { consent: true, user };
  expect(trackFirstUse("GPS_START_TAP", scope)).toBeUndefined();
  expect(fetchStub).not.toHaveBeenCalled();
  connection.mockReturnValue(true);
  fetchStub.mockRejectedValueOnce(new Error("fixture network failure"));
  flushFirstUseEvents(scope);
  const firstBody = fetchStub.mock.calls[0][1]?.body;
  await vi.waitFor(() => {
    flushFirstUseEvents(scope);
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });
  expect(fetchStub.mock.calls[1][1]?.body).toBe(firstBody);
});

test("refusal drops queued events and still attempts the server preference update", async () => {
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  trackFirstUse("GPS_START_TAP", { consent: true, user });
  expect(await setFirstUseConsent(user, false)).toBe(true);
  connection.mockReturnValue(true);
  flushFirstUseEvents({ consent: false, user });
  expect(fetchStub).toHaveBeenCalledTimes(1);
  expect(fetchStub.mock.calls[0][1]?.body).toBe('{"granted":false}');
});
