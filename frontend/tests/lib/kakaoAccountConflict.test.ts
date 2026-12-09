import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  native: true,
  navigate: vi.fn(),
  signInWithCustomToken: vi.fn(),
  browserClose: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => mocks.native } }));
vi.mock("@capacitor/browser", () => ({ Browser: { close: mocks.browserClose, open: vi.fn() } }));
vi.mock("firebase/auth", () => ({ signInWithCustomToken: mocks.signInWithCustomToken }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));
vi.mock("@/lib/auth", () => ({ redirectToLogin: vi.fn() }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: mocks.navigate }));
vi.mock("@/lib/AuthProvider", () => ({ markLoggedIn: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), setAnalyticsUser: vi.fn() }));

import {
  cancelKakaoPendingSignup,
  completeKakaoNewAccount,
  PENDING_CANCEL_WAIT_MS,
  processKakaoOAuthReturn,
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
  /** 외부 브라우저 → 딥링크 복귀 경로: 로그인 화면으로 튕기지 않고 안내 창을 띄운다. */
  it("앱 딥링크 복귀에서 409면 보류 가입 토큰과 함께 안내 창을 띄운다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: "account_exists_other_provider",
      providers: ["google"],
      pendingSignupToken: "pending-token",
    }), { status: 409 })));

    const handled = await processKakaoOAuthReturn(
      "com.runrace.app://kakao/callback?code=abc&state=native%3A%252Fraces%252F7");

    expect(handled).toBe(true);
    expect(getAccountConflict()).toEqual({
      kind: "kakao",
      providers: ["google"],
      returnTo: "/races/7",
      pendingSignupToken: "pending-token",
    });
    expect(mocks.signInWithCustomToken).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalledWith("/login");
  });

  it("다른 실패는 예전처럼 로그인 화면으로", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "kakao_auth_failed" }), { status: 400 })));

    await processKakaoOAuthReturn("com.runrace.app://kakao/callback?code=abc&state=native%3A%252F");

    expect(getAccountConflict()).toBeNull();
    expect(mocks.navigate).toHaveBeenCalledWith("/login");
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
