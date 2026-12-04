// @vitest-environment jsdom
import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  firebaseAuth: { currentUser: null as { uid: string } | null },
  signOut: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({ auth: state.firebaseAuth }));
vi.mock("firebase/auth", () => ({ signOut: state.signOut }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn() }));
vi.mock("@/lib/AuthProvider", () => ({ AUTH_HINT_KEY: "runrace_auth_hint" }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

import { getAccessToken, storeAccessToken } from "@/lib/accessToken";
import { exchangeFirebaseTokenForJwt } from "@/lib/api/client";
import { fetchChallengeWorkoutsPublic } from "@/lib/api/challenges";
import { fetchWorkoutShare } from "@/lib/api/workouts";
import { logout } from "@/lib/auth";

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
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes("/share") ? okJson({ workoutType: "GPS" }) : okJson([{ workoutType: "GPS" }]),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchWorkoutShare(7)).resolves.toEqual({ workoutType: "GPS" });
    await expect(fetchChallengeWorkoutsPublic(5)).resolves.toEqual([{ workoutType: "GPS" }]);

    for (const call of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect((call[1].headers as Record<string, string>).Authorization).toBeUndefined();
    }
  });
});
