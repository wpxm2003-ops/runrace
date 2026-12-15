// @vitest-environment jsdom
import type { User } from "firebase/auth";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { noteAuthUser, storeAccessToken } from "@/lib/accessToken";
import { apiFetch } from "@/lib/api/client";
import { fetchTrainingPlan, TRAINING_PLAN_TIMEOUT_MS, TrainingPlanTimeoutError } from "@/lib/api/training";
import { redirectToLogin } from "@/lib/auth";

const auth = vi.hoisted(() => ({ currentUser: { uid: "runner" } }));
vi.mock("@/lib/firebase", () => ({ auth }));
vi.mock("@/lib/auth", () => ({ redirectToLogin: vi.fn() }));

const plan = { vdot: 45, thresholdPaceSec: 280, subTDays: [0, 3], sourceDistanceM: 5000, sourceTimeSec: 1350 };
const user = {
  uid: "runner",
  getIdToken: vi.fn().mockResolvedValue("firebase-token"),
} as unknown as User;
const never = new Promise<never>(() => {});

beforeEach(() => {
  auth.currentUser = { uid: user.uid };
  noteAuthUser(user.uid);
  vi.mocked(user.getIdToken).mockResolvedValue("firebase-token");
  vi.useFakeTimers();
});

afterEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  [200, ""],
  [200, "  \n"],
  [204, null],
  [200, "null"],
] as const)("accepts a missing plan (HTTP %s with body %j)", async (status, body) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
  expect(await fetchTrainingPlan(user)).toBeNull();
  expect(await apiFetch("/api/another-resource", { user })).toBe(body === "null" ? null : undefined);
});

it.each(["{", "[]", "{}", "0", JSON.stringify({ ...plan, subTDays: [9] })])(
  "rejects malformed plan data (%s)",
  async (body) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body)));
    await expect(fetchTrainingPlan(user)).rejects.toThrow("training_plan_invalid_response");
  },
);

it.each(["token", "headers", "body", "refresh"] as const)(
  "bounds a stalled %s and lets a manual retry get fresh data",
  async (stage) => {
    const fetch = vi.fn()
      .mockImplementation(() => Promise.resolve(Response.json(plan)));
    if (stage === "token") vi.mocked(user.getIdToken).mockReturnValueOnce(never);
    if (stage === "headers") fetch.mockReturnValueOnce(never);
    if (stage === "body") fetch.mockResolvedValueOnce({ ok: true, status: 200, text: () => never });
    if (stage === "refresh") {
      storeAccessToken("expired", user.uid);
      fetch.mockResolvedValueOnce(new Response(null, { status: 401 })).mockReturnValueOnce(never);
    }
    vi.stubGlobal("fetch", fetch);
    const request = fetchTrainingPlan(user);
    expect(fetchTrainingPlan(user)).toBe(request);
    const failure = expect(request).rejects.toBeInstanceOf(TrainingPlanTimeoutError);
    await vi.advanceTimersByTimeAsync(TRAINING_PLAN_TIMEOUT_MS);
    await failure;
    expect(await fetchTrainingPlan(user)).toEqual(plan);
    expect(redirectToLogin).not.toHaveBeenCalled();
  },
);

it("ends repeated 401 after one refresh and leaves login navigation alone", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", fetch);
  await expect(fetchTrainingPlan(user)).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(user.getIdToken).toHaveBeenLastCalledWith(true);
  expect(redirectToLogin).not.toHaveBeenCalled();
});

it("rejects a pending response from a previous authentication session", async () => {
  let respond!: (value: Response) => void;
  const fetch = vi.fn()
    .mockImplementationOnce(() => new Promise<Response>((resolve) => { respond = resolve; }))
    .mockImplementation(() => Promise.resolve(Response.json(null)));
  vi.stubGlobal("fetch", fetch);
  const previous = fetchTrainingPlan(user);
  await vi.advanceTimersByTimeAsync(0);
  auth.currentUser = { uid: "other" };
  noteAuthUser("other");
  expect(await fetchTrainingPlan({ ...user, uid: "other" })).toBeNull();
  respond(Response.json(plan));
  await expect(previous).rejects.toMatchObject({ name: "StaleAuthError" });
});
