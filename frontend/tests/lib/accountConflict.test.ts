import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch, exchangeFirebaseTokenForJwt, CREATE_NEW_ACCOUNT_HEADER } from "@/lib/api/client";
import { AccountExistsError, parseAccountExists } from "@/lib/api/apiError";
import {
  clearAccountConflict,
  getAccountConflict,
  highlightProvider,
  loginUrlForOriginalMethod,
  showAccountConflict,
} from "@/lib/accountConflict";
import { getAccessToken } from "@/lib/accessToken";

const firebaseAuth = vi.hoisted(() => ({ currentUser: null as { uid: string } | null }));

vi.mock("@/lib/auth", () => ({ redirectToLogin: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: firebaseAuth }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

function fakeUser(uid: string) {
  return { uid, getIdToken: vi.fn().mockResolvedValue(`firebase-${uid}`) } as unknown as User;
}

function conflictResponse(body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status: 409,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.stubGlobal("window", { location: { protocol: "http:", pathname: "/my", search: "?tab=1" } });
  vi.stubGlobal("localStorage", new MemoryStorage());
  firebaseAuth.currentUser = null;
  clearAccountConflict();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearAccountConflict();
});

describe("같은 이메일 안내 응답 해석", () => {
  it("409 account_exists_other_provider만 안내로 본다", () => {
    const parsed = parseAccountExists(
      409,
      JSON.stringify({ error: "account_exists_other_provider", providers: ["google", 3], pendingSignupToken: "tok" }),
    );
    expect(parsed).toBeInstanceOf(AccountExistsError);
    expect(parsed?.providers).toEqual(["google"]);
    expect(parsed?.pendingSignupToken).toBe("tok");
    expect(parsed?.status).toBe(409);

    expect(parseAccountExists(409, JSON.stringify({ error: "nickname_unavailable" }))).toBeNull();
    expect(parseAccountExists(400, JSON.stringify({ error: "account_exists_other_provider" }))).toBeNull();
    expect(parseAccountExists(409, "<html>")).toBeNull();
  });
});

describe("Firebase 토큰 교환", () => {
  it("409 안내면 AccountExistsError를 던지고 JWT를 저장하지 않는다", async () => {
    const user = fakeUser("google-uid");
    firebaseAuth.currentUser = user;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      conflictResponse({ error: "account_exists_other_provider", providers: ["kakao"] })));

    const err = await exchangeFirebaseTokenForJwt(user).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AccountExistsError);
    expect((err as AccountExistsError).providers).toEqual(["kakao"]);
    expect(getAccessToken()).toBeNull();
  });

  it("새 계정으로 시작이면 표시 헤더를 붙이고, 성공하면 JWT를 저장한다", async () => {
    const user = fakeUser("google-uid");
    firebaseAuth.currentUser = user;
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ accessToken: "jwt-new", firebaseUid: "google-uid" }),
      { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await exchangeFirebaseTokenForJwt(user, false, undefined, { createNewAccount: true });

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers[CREATE_NEW_ACCOUNT_HEADER]).toBe("true");
    expect(getAccessToken()).toBe("jwt-new");
  });

  it("평소 교환에는 표시 헤더가 없다", async () => {
    const user = fakeUser("google-uid");
    firebaseAuth.currentUser = user;
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await exchangeFirebaseTokenForJwt(user);

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers[CREATE_NEW_ACCOUNT_HEADER]).toBeUndefined();
  });

  it("새 계정 요청이 실패하면 조용히 넘기지 않는다", async () => {
    const user = fakeUser("google-uid");
    firebaseAuth.currentUser = user;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "unauthorized", code: "account_withdrawn" }), { status: 401 })));

    await expect(
      exchangeFirebaseTokenForJwt(user, false, undefined, { createNewAccount: true }),
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe("일반 API 요청의 409 안내", () => {
  it("로그인 화면을 거치지 않았어도 전역 안내 창을 띄운다", async () => {
    const user = fakeUser("google-uid");
    firebaseAuth.currentUser = user;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      conflictResponse({ error: "account_exists_other_provider", providers: ["kakao"] })));

    await expect(apiFetch("/api/me", { user })).rejects.toBeInstanceOf(AccountExistsError);

    expect(getAccountConflict()).toEqual({ kind: "firebase", providers: ["kakao"], returnTo: "/my?tab=1" });
  });
});

describe("안내 창 상태", () => {
  it("이미 떠 있으면 처음 안내를 유지한다", () => {
    showAccountConflict({ kind: "firebase", providers: ["google"], returnTo: "/" });
    showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/x" });
    expect(getAccountConflict()?.providers).toEqual(["google"]);
  });

  it("원래 방법 로그인 화면 주소에 강조 방법과 돌아갈 곳을 싣는다", () => {
    expect(loginUrlForOriginalMethod({ kind: "firebase", providers: ["kakao"], returnTo: "/challenges/3" }))
      .toBe("/login?highlight=kakao&return=%2Fchallenges%2F3");
    expect(loginUrlForOriginalMethod({ kind: "kakao", providers: ["google"], returnTo: "/", pendingSignupToken: "t" }))
      .toBe("/login?highlight=google");
    expect(loginUrlForOriginalMethod({ kind: "firebase", providers: ["apple"], returnTo: "/" })).toBe("/login");
    expect(highlightProvider(["apple", "google", "kakao"])).toBe("google");
  });
});

describe("안내 우선순위와 돌아갈 곳", () => {
  it("로그인 흐름의 안내는 먼저 뜬 일반 요청 안내를 바꾼다", () => {
    showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/" });
    showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/races/7" }, { replace: true });
    expect(getAccountConflict()?.returnTo).toBe("/races/7");
  });

  it("로그인 화면에서 받은 409는 로그인 화면이 아니라 그 화면의 return으로 돌아간다", async () => {
    vi.stubGlobal("window", {
      location: { protocol: "http:", pathname: "/login", search: "?return=%2Fraces%2F7&highlight=kakao" },
    });
    const user = fakeUser("google-uid");
    firebaseAuth.currentUser = user;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      conflictResponse({ error: "account_exists_other_provider", providers: ["kakao"] })));

    await expect(apiFetch("/api/me", { user })).rejects.toBeInstanceOf(AccountExistsError);

    expect(getAccountConflict()?.returnTo).toBe("/races/7");
  });

  it("로그인 화면 return이 없거나 위험하면 첫 화면으로", async () => {
    vi.stubGlobal("window", { location: { protocol: "http:", pathname: "/login", search: "?return=%2F%2Fevil.com" } });
    const user = fakeUser("google-uid");
    firebaseAuth.currentUser = user;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      conflictResponse({ error: "account_exists_other_provider", providers: ["kakao"] })));

    await expect(apiFetch("/api/me", { user })).rejects.toBeInstanceOf(AccountExistsError);

    expect(getAccountConflict()?.returnTo).toBe("/");
  });
});
