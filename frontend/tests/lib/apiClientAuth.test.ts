import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiUrl,
  apiFetch,
  exchangeFirebaseTokenForJwt,
  publicFetch,
} from "@/lib/api/client";
import {
  getAccessToken,
  getStoredAuthUid,
  storeAccessToken,
} from "@/lib/accessToken";

const firebaseAuth = vi.hoisted(() => ({
  currentUser: null as { uid: string } | null,
}));
const capacitorState = vi.hoisted(() => ({ native: false }));

vi.mock("@/lib/auth", () => ({ redirectToLogin: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: firebaseAuth }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => capacitorState.native },
}));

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
  return {
    uid,
    getIdToken: vi.fn().mockResolvedValue(`firebase-${uid}`),
  } as unknown as User;
}

function okJson(body: unknown = { ok: true }): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.stubGlobal("window", { location: { protocol: "http:" } });
  vi.stubGlobal("localStorage", new MemoryStorage());
  firebaseAuth.currentUser = null;
  capacitorState.native = false;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("API base URL 환경 판정", () => {
  it("Capacitor localhost WebView에서는 설정된 절대 API 주소를 보존한다", () => {
    capacitorState.native = true;
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.runrace.test");
    vi.stubGlobal("window", {
      location: { protocol: "http:", origin: "http://localhost" },
    });

    expect(apiUrl("/api/me")).toBe("https://api.runrace.test/api/me");
  });

  it("일반 웹의 교차 출처 API 주소는 같은 출처 프록시 경로로 바꾼다", () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.runrace.test");
    vi.stubGlobal("window", {
      location: { protocol: "https:", origin: "https://runrace.test" },
    });

    expect(apiUrl("/api/me")).toBe("/api/me");
  });
});

describe("API JWT 소유자 검증", () => {
  it("전달된 사용자와 저장 UID가 다르면 다른 계정 JWT 대신 해당 Firebase 토큰을 쓴다", async () => {
    storeAccessToken("jwt-user-b", "user-b");
    const userA = fakeUser("user-a");
    const fetchMock = vi.fn().mockResolvedValue(okJson());
    vi.stubGlobal("fetch", fetchMock);

    await apiFetch("/api/test", { user: userA });

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer firebase-user-a");
    expect(userA.getIdToken).toHaveBeenCalledWith(false);
  });

  it("401 재시도도 다른 계정 JWT를 지우거나 사용하지 않는다", async () => {
    storeAccessToken("jwt-user-b", "user-b");
    const userA = fakeUser("user-a");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 }))
      .mockResolvedValueOnce(okJson());
    vi.stubGlobal("fetch", fetchMock);

    await apiFetch("/api/test", { user: userA });

    const firstHeaders = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    const retryHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(firstHeaders.Authorization).toBe("Bearer firebase-user-a");
    expect(retryHeaders.Authorization).toBe("Bearer firebase-user-a");
    expect(getAccessToken()).toBe("jwt-user-b");
    expect(getStoredAuthUid()).toBe("user-b");
  });

  it("선택 인증 공개 조회도 전달 사용자와 다른 저장 JWT를 쓰지 않는다", async () => {
    storeAccessToken("jwt-user-b", "user-b");
    const userA = fakeUser("user-a");
    const fetchMock = vi.fn().mockResolvedValue(okJson());
    vi.stubGlobal("fetch", fetchMock);

    await publicFetch("/api/public-test", userA);

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer firebase-user-a");
  });

  it("토큰 교환 중 계정이 바뀌면 늦게 온 응답이 현재 계정 JWT를 덮지 않는다", async () => {
    storeAccessToken("jwt-user-b", "user-b");
    firebaseAuth.currentUser = { uid: "user-b" };
    const userA = fakeUser("user-a");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okJson({
      accessToken: "late-jwt-user-a",
      firebaseUid: "user-a",
    })));

    await exchangeFirebaseTokenForJwt(userA);

    expect(getAccessToken()).toBe("jwt-user-b");
    expect(getStoredAuthUid()).toBe("user-b");
  });

  it("401 뒤 Firebase 토큰 갱신이 멈춰도 AbortSignal로 대기를 끝낸다", async () => {
    storeAccessToken("expired-jwt", "user-a");
    const never = new Promise<string>(() => {});
    const userA = {
      uid: "user-a",
      getIdToken: vi.fn().mockReturnValue(never),
    } as unknown as User;
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("unauthorized", { status: 401 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    const request = apiFetch("/api/test", { user: userA, signal: controller.signal });
    await vi.waitFor(() => expect(userA.getIdToken).toHaveBeenCalledWith(true));
    controller.abort();

    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

/** exp만 든 가짜 JWT — 서명은 클라이언트가 보지 않는다. */
function jwtWithExp(expSec: number): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${b64({ alg: "HS256" })}.${b64({ exp: expSec })}.sig`;
}

describe("선택 인증 공개 조회의 만료 JWT", () => {
  // 선택 인증 경로는 만료 토큰을 401 없이 익명으로 처리한다 — 가져온 기록이 404·목록에서 빠지므로
  // 만료 JWT를 그대로 보내지 않고 다시 발급받아야 한다.
  it("만료된 저장 JWT는 새로 발급받아 보낸다", async () => {
    storeAccessToken(jwtWithExp(Math.floor(Date.now() / 1000) - 60), "user-a");
    firebaseAuth.currentUser = { uid: "user-a" };
    const userA = fakeUser("user-a");
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
      String(url).endsWith("/api/auth/login")
        ? okJson({ accessToken: "fresh-jwt", firebaseUid: "user-a" })
        : okJson(),
    );
    vi.stubGlobal("fetch", fetchMock);

    await publicFetch("/api/workouts/7/share", userA);

    const shareCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/share"));
    const headers = (shareCall?.[1] as RequestInit | undefined)?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer fresh-jwt");
  });

  it("user가 없으면 만료 JWT를 보내지 않는다(익명으로 조회)", async () => {
    storeAccessToken(jwtWithExp(Math.floor(Date.now() / 1000) - 60), "user-a");
    const fetchMock = vi.fn().mockResolvedValue(okJson());
    vi.stubGlobal("fetch", fetchMock);

    await publicFetch("/api/workouts/7/share");

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it("아직 유효한 저장 JWT는 그대로 쓴다", async () => {
    const valid = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
    storeAccessToken(valid, "user-a");
    const fetchMock = vi.fn().mockResolvedValue(okJson());
    vi.stubGlobal("fetch", fetchMock);

    await publicFetch("/api/workouts/7/share");

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${valid}`);
  });
});
