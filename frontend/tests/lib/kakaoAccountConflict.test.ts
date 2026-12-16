import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  native: true,
  navigate: vi.fn(),
  signInWithCustomToken: vi.fn(),
  browserClose: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => mocks.native } }));
vi.mock("@capacitor/browser", () => ({ Browser: { close: mocks.browserClose, open: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("firebase/auth", () => ({ signInWithCustomToken: mocks.signInWithCustomToken }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));
vi.mock("@/lib/auth", () => ({ redirectToLogin: vi.fn() }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: mocks.navigate }));
vi.mock("@/lib/AuthProvider", () => ({ markLoggedIn: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), setAnalyticsUser: vi.fn() }));

import {
  cancelKakaoPendingSignup,
  completeKakaoLogin,
  completeKakaoNewAccount,
  consumeKakaoAttempt,
  PENDING_CANCEL_WAIT_MS,
  processKakaoOAuthReturn,
  showKakaoAccountConflict,
  startKakaoLogin,
} from "@/lib/kakaoAuth";
import { clearAccountConflict, getAccountConflict } from "@/lib/accountConflict";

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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.native = true;
  vi.stubGlobal("window", { location: { protocol: "https:", origin: "https://runrace.co.kr" } });
  vi.stubGlobal("sessionStorage", new MemoryStorage());
  vi.stubGlobal("localStorage", new MemoryStorage());
  clearAccountConflict();
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearAccountConflict();
});

describe("카카오 로그인 — 같은 이메일 안내", () => {
  it("콜백 교환 409는 보류 가입 토큰과 함께 같은 이메일 안내를 유지한다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: "account_exists_other_provider",
      providers: ["google"],
      pendingSignupToken: "pending-token",
    }), { status: 409 })));

    const fail = await completeKakaoLogin("abc", new AbortController().signal).catch((error) => error);
    expect(showKakaoAccountConflict(fail, "/races/7")).toBe(true);
    expect(getAccountConflict()).toEqual({
      kind: "kakao",
      providers: ["google"],
      returnTo: "/races/7",
      pendingSignupToken: "pending-token",
    });
    expect(mocks.signInWithCustomToken).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalledWith("/login");
  });

  it("앱 콜백은 현재 시도와 일치해야 하며 한 번만 처리한다", async () => {
    await startKakaoLogin("/workout/indoor");
    const { state } = JSON.parse(sessionStorage.getItem("runrace_kakao_attempt")!);
    const url = (value: string) => `com.runrace.app://kakao/callback?code=abc&state=${encodeURIComponent(value)}`;
    await processKakaoOAuthReturn(url("native:wrong"));
    expect(mocks.navigate).not.toHaveBeenCalled();
    await processKakaoOAuthReturn(url(state));
    await processKakaoOAuthReturn(url(state));
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(
      `/kakao/callback?state=${encodeURIComponent(state)}&code=abc`, { replace: true },
    );
    expect(consumeKakaoAttempt(state)).toBe("/workout/indoor");
    expect(consumeKakaoAttempt(state)).toBeNull();
  });

  it("새 계정 — 인가 코드가 아니라 보류 가입 토큰으로 요청한다", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ firebaseCustomToken: "custom" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await completeKakaoNewAccount("pending-token");

    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/auth/kakao/new-account");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ pendingSignupToken: "pending-token" });
    expect(mocks.signInWithCustomToken).toHaveBeenCalledWith(expect.anything(), "custom");
  });
});

describe("보류 가입 버리기", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("서버가 응답하지 않아도 정해진 시간 뒤에는 넘어간다(안내 창에 갇히지 않게)", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    let done = false;
    const pending = cancelKakaoPendingSignup("pending-token").then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(PENDING_CANCEL_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(done).toBe(true);
  });

  it("버리기가 실패해도 던지지 않는다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("network down");
    }));
    await expect(cancelKakaoPendingSignup("pending-token")).resolves.toBeUndefined();
  });
});
