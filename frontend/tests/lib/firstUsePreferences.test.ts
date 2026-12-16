// @vitest-environment jsdom
import type { User } from "firebase/auth";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  auth: { currentUser: null as User | null },
  get: vi.fn(),
  set: vi.fn(),
  track: vi.fn(),
  handoff: vi.fn(),
}));
vi.mock("@/lib/firebase", () => ({ auth: fake.auth }));
vi.mock("@/lib/firstUseEvents", () => ({
  clearFirstUseEvents: vi.fn(),
  firstUseAvailable: () => true,
  flushFirstUseEvents: vi.fn(),
  getFirstUseConsent: fake.get,
  handoffFirstUseSignup: fake.handoff,
  setFirstUseConsent: fake.set,
  trackFirstUse: fake.track,
}));

const runner = { uid: "synthetic-runner" } as User;
const other = { uid: "other-runner" } as User;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_FIRST_USE_ANALYTICS_ENABLED", "1");
  sessionStorage.clear();
  localStorage.clear();
  fake.auth.currentUser = null;
  fake.get.mockResolvedValue(true);
  fake.set.mockResolvedValue(true);
  fake.handoff.mockResolvedValue(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("keeps guest consent out of an existing login, even if its account date looks recent", async () => {
  const policy = await import("@/lib/firstUsePreferences");
  const { storeAccessToken } = await import("@/lib/accessToken");
  policy.observeFirstUseUser(null);
  expect(policy.recordFirstUse("HOME_VIEW")).toBe(false);
  policy.chooseFirstUse(true);
  expect(policy.recordFirstUse("HOME_VIEW")).toBe(true);
  policy.beginFirstUseLogin();
  fake.auth.currentUser = runner;
  storeAccessToken("fixture", runner.uid);
  policy.completeFirstUseLogin(runner, new Date().toISOString(), false);
  await Promise.resolve();
  expect(fake.get).not.toHaveBeenCalled();
  expect(fake.handoff).not.toHaveBeenCalled();
  expect(policy.recordFirstUse("GPS_START_TAP")).toBe(false);
});

it("stops collecting immediately on an offline withdrawal and retries only on the same account", async () => {
  const policy = await import("@/lib/firstUsePreferences");
  const { storeAccessToken } = await import("@/lib/accessToken");
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  function switchTo(user: User) {
    fake.auth.currentUser = user;
    storeAccessToken("fixture", user.uid);
    policy.observeFirstUseUser(user);
  }
  switchTo(runner);
  policy.chooseFirstUse(true);
  await vi.waitFor(() => expect(policy.recordFirstUse("GPS_START_TAP")).toBe(true));
  connection.mockReturnValue(false);
  policy.chooseFirstUse(false);
  expect(policy.recordFirstUse("ZERO_SAVE_TAP")).toBe(false);
  switchTo(other);
  connection.mockReturnValue(true);
  policy.refreshFirstUse();
  await Promise.resolve();
  expect(fake.get).not.toHaveBeenCalledWith(other);
  expect(fake.set).not.toHaveBeenCalledWith(other, false);
  expect(policy.recordFirstUse("GPS_START_TAP")).toBe(false);
  switchTo(runner);
  await vi.waitFor(() => expect(fake.set).toHaveBeenCalledWith(runner, false));
  expect(policy.recordFirstUse("GPS_START_TAP")).toBe(false);
});

it("does not restore an older approval when the device cannot persist a withdrawal", async () => {
  const policy = await import("@/lib/firstUsePreferences");
  const { storeAccessToken } = await import("@/lib/accessToken");
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  fake.auth.currentUser = runner;
  storeAccessToken("fixture", runner.uid);
  policy.observeFirstUseUser(runner);
  policy.chooseFirstUse(true);
  await vi.waitFor(() => expect(policy.recordFirstUse("GPS_START_TAP")).toBe(true));
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  connection.mockReturnValue(false);
  policy.chooseFirstUse(false);
  expect(policy.recordFirstUse("GPS_START_TAP")).toBe(false);
  connection.mockReturnValue(true);
  policy.refreshFirstUse();
  await vi.waitFor(() => expect(fake.set).toHaveBeenCalledWith(runner, false));
  expect(policy.recordFirstUse("GPS_START_TAP")).toBe(false);
  write.mockRestore();
});
