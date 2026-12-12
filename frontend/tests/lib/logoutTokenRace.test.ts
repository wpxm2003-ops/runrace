// @vitest-environment jsdom
import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  firebaseAuth: { currentUser: null as { uid: string } | null },
  signOut: vi.fn(),
  nativeNavigate: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({ auth: state.firebaseAuth }));
vi.mock("firebase/auth", () => ({ signOut: state.signOut }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: state.nativeNavigate }));
vi.mock("@/lib/AuthProvider", () => ({ AUTH_HINT_KEY: "runrace_auth_hint" }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

import { getAccessToken, isLoggingOut, onLogoutStart, storeAccessToken } from "@/lib/accessToken";
import { StaleAuthError } from "@/lib/api/apiError";
import { apiFetch, exchangeFirebaseTokenForJwt, publicFetch, uploadMultipart } from "@/lib/api/client";
import { reportClientError } from "@/lib/api/errors";
import { fetchPrizeImageObjectUrl } from "@/lib/api/prizes";
import { registerDeviceToken } from "@/lib/api/push";
import { fetchChallengeWorkoutPage, fetchChallengeWorkouts } from "@/lib/api/challenges";
import { fetchWorkoutShare } from "@/lib/api/workouts";
import { logout } from "@/lib/auth";
import {
  currentRegisteredPushToken,
  forgetRegisteredPushToken,
  queuePushWrite,
  rememberRegisteredPushToken,
} from "@/lib/pushPermission";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function okJson(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const userA = { uid: "user-a", getIdToken: vi.fn(async () => "firebase-user-a") } as unknown as User;

beforeEach(() => {
  localStorage.clear();
  state.firebaseAuth.currentUser = null;
  state.signOut.mockReset();
  state.nativeNavigate.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("로그아웃과 토큰 교환 경합", () => {
  it("로그아웃 중에 끝난 토큰 교환은 JWT를 저장하지 않는다", async () => {
    // signOut이 끝나기 전에는 Firebase currentUser가 아직 이전 계정이다.
    state.firebaseAuth.currentUser = { uid: "user-a" };
    const loginResponse = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => loginResponse.promise));
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);

    const exchange = exchangeFirebaseTokenForJwt(userA);
    await Promise.resolve();
    const loggingOut = logout();

    loginResponse.resolve(okJson({ accessToken: "late-jwt", firebaseUid: "user-a" }));
    await exchange;
    expect(getAccessToken()).toBeNull();

    state.firebaseAuth.currentUser = null;
    signOutDone.resolve();
    await loggingOut;
    expect(getAccessToken()).toBeNull();
  });

  it("로그아웃 중에 도착한 같은 이메일(409) 응답은 안내 대신 StaleAuthError로 끝난다", async () => {
    state.firebaseAuth.currentUser = { uid: "user-a" };
    const loginResponse = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => loginResponse.promise));
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);

    const exchange = exchangeFirebaseTokenForJwt(userA);
    const settled = exchange.catch((e: unknown) => e);
    await Promise.resolve();
    const loggingOut = logout();

    loginResponse.resolve(
      new Response(JSON.stringify({ error: "account_exists_other_provider", providers: ["kakao"] }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(await settled).toBeInstanceOf(StaleAuthError);

    state.firebaseAuth.currentUser = null;
    signOutDone.resolve();
    await loggingOut;
  });

  it("signOut이 지연되는 중에 새로 시작한 교환은 토큰을 저장하지 않는다", async () => {
    state.firebaseAuth.currentUser = { uid: "user-a" };
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);
    const fetchMock = vi.fn(async () => okJson({ accessToken: "new-jwt", firebaseUid: "user-a" }));
    vi.stubGlobal("fetch", fetchMock);

    const loggingOut = logout();
    expect(isLoggingOut()).toBe(true);
    // 로그아웃 중 다른 화면이 교환을 시도해도 시작하지 않고, 저장도 되지 않는다.
    await exchangeFirebaseTokenForJwt(userA);
    storeAccessToken("direct-write", "user-a");
    expect(getAccessToken()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    state.firebaseAuth.currentUser = null;
    signOutDone.resolve();
    await loggingOut;
    expect(isLoggingOut()).toBe(false);
    expect(getAccessToken()).toBeNull();
  });

  it("로그아웃 중에는 저장 JWT를 요청에 붙이지 않는다", async () => {
    storeAccessToken("jwt-a", "user-a");
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);
    const fetchMock = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchMock);

    const loggingOut = logout();
    await publicFetch("/api/challenges/5");
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();

    signOutDone.resolve();
    await loggingOut;
  });

  it("로그아웃을 시작하면 사용자 상태를 즉시 내리라고 동기로 알린다", async () => {
    const listener = vi.fn();
    const off = onLogoutStart(listener);
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);

    const loggingOut = logout();
    expect(listener).toHaveBeenCalledTimes(1);

    signOutDone.resolve();
    await loggingOut;
    off();
  });

  it("signOut이 실패하면 'failed'를 돌려주고 홈으로 가지 않으며, 상태를 풀고 토큰을 지운다(다시 시도 가능)", async () => {
    storeAccessToken("jwt-a", "user-a");
    state.signOut.mockRejectedValueOnce(new Error("network"));

    await expect(logout()).resolves.toBe("failed");

    expect(isLoggingOut()).toBe(false);
    expect(getAccessToken()).toBeNull();
    expect(state.nativeNavigate).not.toHaveBeenCalled();

    state.signOut.mockResolvedValueOnce(undefined);
    await expect(logout()).resolves.toBe("done");
    expect(state.nativeNavigate).toHaveBeenCalledWith("/");
  });

  it("진행 중에 로그아웃을 또 누르면 막는다", async () => {
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);

    const first = logout();
    await expect(logout()).resolves.toBe("busy");
    signOutDone.resolve();

    await expect(first).resolves.toBe("done");
    expect(state.signOut).toHaveBeenCalledTimes(1);
  });

  it("signOut이 끝난 뒤에도 토큰을 다시 지운다", async () => {
    storeAccessToken("jwt-a", "user-a");
    state.signOut.mockImplementation(async () => {
      // signOut 도중 다른 경로가 토큰을 다시 썼다고 가정
      storeAccessToken("jwt-written-during-signout", "user-a");
    });

    await logout();

    expect(getAccessToken()).toBeNull();
  });
});

describe("공개 조회는 항상 익명", () => {
  it("저장 JWT(만료 포함)가 있고 Firebase가 실패해도 공개 GPS 공유와 레이스 목록을 토큰 없이 받는다", async () => {
    storeAccessToken("expired-jwt", "user-a");
    state.firebaseAuth.currentUser = { uid: "user-a" };
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/share")) return okJson({ workoutType: "GPS" });
      const items = [{ workoutType: "GPS" }];
      return String(url).includes("size=5") ? okJson({ items, nextCursor: null }) : okJson(items);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchWorkoutShare(7)).resolves.toEqual({ workoutType: "GPS" });
    await expect(fetchChallengeWorkouts(5)).resolves.toEqual([{ workoutType: "GPS" }]);
    await expect(fetchChallengeWorkoutPage(5, "prev+position")).resolves.toEqual({
      items: [{ workoutType: "GPS" }], nextCursor: null,
    });
    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain("/workouts?size=5&cursor=prev%2Bposition");

    for (const call of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect((call[1].headers as Record<string, string>).Authorization).toBeUndefined();
    }
  });
});

describe("로그아웃 중 이미 진행 중이던 인증 요청", () => {
  it("Firebase 토큰을 기다리던 요청은 로그아웃이 시작되면 보내지 않는다", async () => {
    const token = deferred<string>();
    const slowUser = { uid: "user-a", getIdToken: vi.fn(() => token.promise) } as unknown as User;
    const fetchMock = vi.fn(async () => okJson([]));
    vi.stubGlobal("fetch", fetchMock);
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);

    const request = apiFetch("/api/challenges/5/pending-approvals", { user: slowUser, redirectOn401: false });
    const loggingOut = logout();
    token.resolve("firebase-user-a");

    await expect(request).rejects.toBeInstanceOf(StaleAuthError);
    expect(fetchMock).not.toHaveBeenCalled();

    signOutDone.resolve();
    await loggingOut;
  });

  it("401 뒤 재시도 직전에 로그아웃이 시작되면 다시 보내지 않는다", async () => {
    storeAccessToken("jwt-a", "user-a");
    const first = deferred<Response>();
    const fetchMock = vi.fn(() => first.promise);
    vi.stubGlobal("fetch", fetchMock);
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);

    const request = apiFetch("/api/challenges/5/pending-approvals", { user: userA, redirectOn401: false });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const loggingOut = logout();
    first.resolve(new Response("expired", { status: 401 }));

    await expect(request).rejects.toBeInstanceOf(StaleAuthError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    signOutDone.resolve();
    await loggingOut;
  });

  it("공개 조회는 헤더를 준비하는 사이 로그아웃이 시작되면 익명으로 보낸다", async () => {
    const token = deferred<string>();
    const slowUser = { uid: "user-a", getIdToken: vi.fn(() => token.promise) } as unknown as User;
    const fetchMock = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchMock);
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);

    const request = publicFetch("/api/challenges/5", slowUser);
    const loggingOut = logout();
    token.resolve("firebase-user-a");
    await request;

    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();

    signOutDone.resolve();
    await loggingOut;
  });
});

describe("직접 토큰을 쓰는 요청도 로그아웃이 시작되면 이전 계정 토큰으로 보내지 않는다", () => {
  function slowUserAndLogout() {
    const token = deferred<string>();
    const slowUser = { uid: "user-a", getIdToken: vi.fn(() => token.promise) } as unknown as User;
    const signOutDone = deferred<void>();
    state.signOut.mockImplementation(() => signOutDone.promise);
    return { token, slowUser, signOutDone };
  }

  it("이미지 업로드: 토큰 대기 중 로그아웃이 시작되면 StaleAuthError로 멈추고 보내지 않는다", async () => {
    const { token, slowUser, signOutDone } = slowUserAndLogout();
    const fetchMock = vi.fn(async () => okJson({ url: "u" }));
    vi.stubGlobal("fetch", fetchMock);

    const upload = uploadMultipart("/api/uploads/image", new File(["x"], "a.jpg"), slowUser, "url", { precompressed: true });
    const loggingOut = logout();
    token.resolve("firebase-user-a");

    await expect(upload).rejects.toBeInstanceOf(StaleAuthError);
    expect(fetchMock).not.toHaveBeenCalled();
    signOutDone.resolve();
    await loggingOut;
  });

  it("경품 이미지: 토큰 대기 중 로그아웃이 시작되면 보내지 않고, 401·로그인 유도로 분류하지 않는다", async () => {
    const { token, slowUser, signOutDone } = slowUserAndLogout();
    const fetchMock = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchMock);

    const request = fetchPrizeImageObjectUrl(5, 1, slowUser);
    const loggingOut = logout();
    token.resolve("firebase-user-a");

    const error = await request.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StaleAuthError);
    expect(String(error)).not.toMatch(/401|로그인|Unauthenticated|invalid_token|missing_bearer_token/);
    expect(fetchMock).not.toHaveBeenCalled();
    signOutDone.resolve();
    await loggingOut;
  });

  it("오류 보고: 토큰 대기 중 로그아웃이 시작되면 익명으로 이어서 보낸다", async () => {
    const { token, signOutDone } = slowUserAndLogout();
    state.firebaseAuth.currentUser = { uid: "user-a", getIdToken: () => token.promise } as unknown as { uid: string };
    const fetchMock = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchMock);

    const reporting = reportClientError({ message: "boom-" + Math.random(), kind: "error" });
    const loggingOut = logout();
    token.resolve("firebase-user-a");
    await reporting;

    const errorCall = (fetchMock.mock.calls as unknown as [string, RequestInit][]).find(([url]) =>
      String(url).includes("/api/client-errors"),
    );
    expect(errorCall).toBeDefined();
    expect((errorCall![1].headers as Record<string, string>).Authorization).toBeUndefined();
    signOutDone.resolve();
    await loggingOut;
  });
});

describe("로그아웃 시 푸시 토큰 해제", () => {
  afterEach(() => {
    const left = currentRegisteredPushToken();
    if (left) forgetRegisteredPushToken(left);
  });

  it("인증 토큰을 지우기 전에 등록한 푸시 토큰을 해제한다", async () => {
    storeAccessToken("jwt-a", "user-a");
    state.firebaseAuth.currentUser = userA as unknown as { uid: string };
    state.signOut.mockResolvedValue(undefined);
    rememberRegisteredPushToken("fcm-1", "android", userA.uid);
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(logout()).resolves.toBe("done");

    const call = (fetchMock.mock.calls as unknown as [string, RequestInit][]).find(([url]) =>
      String(url).includes("/api/me/device-tokens"),
    );
    expect(call).toBeDefined();
    expect(call![1].method).toBe("DELETE");
    expect(JSON.parse(String(call![1].body))).toEqual({ fcmToken: "fcm-1", platform: "android" });
    expect((call![1].headers as Record<string, string>).Authorization).toBe("Bearer jwt-a");
    expect(currentRegisteredPushToken()).toBeNull();
    expect(getAccessToken()).toBeNull();
  });

  it("등록 요청이 진행 중이면 응답 뒤 해제하고 로그아웃한다", async () => {
    storeAccessToken("jwt-a", "user-a");
    state.firebaseAuth.currentUser = userA;
    state.signOut.mockResolvedValue(undefined);
    const response = deferred<Response>();
    const fetchMock = vi.fn((_url: string, init: RequestInit) =>
      init.method === "POST" ? response.promise : Promise.resolve(new Response(null, { status: 204 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const post = queuePushWrite(() => registerDeviceToken(userA, "fcm-in-flight", "android"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const signingOut = logout();
    expect(state.signOut).not.toHaveBeenCalled();
    response.resolve(new Response(null, { status: 204 }));
    await post;
    await expect(signingOut).resolves.toBe("done");
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual(["POST", "DELETE"]);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({
      fcmToken: "fcm-in-flight",
      platform: "android",
    });
    expect(currentRegisteredPushToken()).toBeNull();
  });

  it("해제가 실패해도 로그아웃은 끝난다", async () => {
    storeAccessToken("jwt-a", "user-a");
    state.firebaseAuth.currentUser = userA as unknown as { uid: string };
    state.signOut.mockResolvedValue(undefined);
    rememberRegisteredPushToken("fcm-1", "android", userA.uid);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("network down"); }));

    await expect(logout()).resolves.toBe("done");
    expect(getAccessToken()).toBeNull();
    expect(state.nativeNavigate).toHaveBeenCalledWith("/");
  });
});
