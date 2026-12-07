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

function user(uid: string): User {
  return { uid, getIdToken: vi.fn(async () => `firebase-${uid}`) } as unknown as User;
}

/** 인증 세대·관찰 UID는 모듈 상태라 테스트마다 새로 불러온다. */
async function load() {
  vi.resetModules();
  const token = await import("@/lib/accessToken");
  const client = await import("@/lib/api/client");
  const prizes = await import("@/lib/api/prizes");
  const apiError = await import("@/lib/api/apiError");
  const auth = await import("@/lib/auth");
  const errors = await import("@/lib/api/errors");
  return { ...token, ...client, ...prizes, ...apiError, logout: auth.logout, reportClientError: errors.reportClientError };
}

beforeEach(() => {
  localStorage.clear();
  state.firebaseAuth.currentUser = null;
  state.signOut.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("앱 로그아웃을 거치지 않는 계정 변경", () => {
  it("로그인된 계정이 다른 계정으로 바뀌거나 사라지면 세대를 올리고 이전 계정 JWT를 지운다", async () => {
    const m = await load();
    m.noteAuthUser(null);
    const g0 = m.currentAuthGeneration();
    m.noteAuthUser("user-a");
    // 로그인(없음 → A)은 세대를 올리지 않는다 — 진행 중인 로그인 토큰 교환을 버리지 않게.
    expect(m.currentAuthGeneration()).toBe(g0);

    m.storeAccessToken("jwt-a", "user-a");
    m.noteAuthUser("user-b");
    expect(m.currentAuthGeneration()).toBe(g0 + 1);
    expect(m.getAccessToken()).toBeNull();

    m.noteAuthUser(null);
    expect(m.currentAuthGeneration()).toBe(g0 + 2);
  });

  it("다른 탭에서 계정이 바뀐 뒤 이전 User로 시작한 요청은 보내지 않는다(StaleAuthError)", async () => {
    const m = await load();
    const fetchMock = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchMock);
    state.firebaseAuth.currentUser = { uid: "user-b" };
    m.noteAuthUser("user-a");
    m.noteAuthUser("user-b");

    await expect(m.apiFetch("/api/me", { user: user("user-a") })).rejects.toBeInstanceOf(m.StaleAuthError);
    await expect(
      m.uploadMultipart("/api/uploads/image", new File(["x"], "a.jpg"), user("user-a"), "url", { precompressed: true }),
    ).rejects.toBeInstanceOf(m.StaleAuthError);
    await expect(m.fetchPrizeImageObjectUrl(5, 1, user("user-a"))).rejects.toBeInstanceOf(m.StaleAuthError);
    expect(fetchMock).not.toHaveBeenCalled();

    // 현재 계정의 요청은 그대로 나간다.
    await m.apiFetch("/api/me", { user: user("user-b") });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("로그아웃이 끝난 뒤 남은 User 객체로는 요청하지 않는다(캐시 토큰이 살아 있어도)", async () => {
    const m = await load();
    const fetchMock = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchMock);
    const a = user("user-a");
    state.firebaseAuth.currentUser = { uid: "user-a" };
    m.noteAuthUser("user-a");
    state.signOut.mockImplementation(async () => {
      state.firebaseAuth.currentUser = null;
    });
    await m.logout();
    m.noteAuthUser(null);

    await expect(m.apiFetch("/api/workouts/indoor", { method: "POST", user: a, body: {} })).rejects.toBeInstanceOf(
      m.StaleAuthError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("오류 보고: 토큰을 받는 사이 currentUser가 바뀌면(세대가 오르기 전이라도) 익명으로 보낸다", async () => {
    const m = await load();
    const token = deferred<string>();
    state.firebaseAuth.currentUser = { uid: "user-a", getIdToken: () => token.promise } as unknown as { uid: string };
    m.noteAuthUser("user-a");
    const fetchMock = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchMock);

    const reporting = m.reportClientError({ message: "boom", kind: "error" });
    // Firebase는 리스너 통지(noteAuthUser → 세대 증가)보다 currentUser를 먼저 바꾼다.
    state.firebaseAuth.currentUser = { uid: "user-b" };
    token.resolve("firebase-user-a");
    await reporting;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });
});

describe("응답을 기다리는 사이 로그아웃", () => {
  it("본문이 늦게 오는 사이 계정이 바뀌면 apiFetch·업로드 모두 이전 계정 데이터를 돌려주지 않는다", async () => {
    const m = await load();
    state.firebaseAuth.currentUser = { uid: "user-a" };
    m.noteAuthUser("user-a");
    const bodies = [deferred<string>(), deferred<string>()];
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      const body = bodies[call++];
      return { ok: true, status: 200, text: () => body.promise, json: async () => JSON.parse(await body.promise) } as unknown as Response;
    }));

    const profile = m.apiFetch("/api/me", { user: user("user-a") });
    const upload = m.uploadMultipart("/api/uploads/image", new File(["x"], "a.jpg"), user("user-a"), "url", { precompressed: true });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    state.firebaseAuth.currentUser = { uid: "user-b" };
    m.noteAuthUser("user-b");
    bodies[0].resolve(JSON.stringify({ nickname: "A" }));
    bodies[1].resolve(JSON.stringify({ url: "https://cdn/a.jpg" }));

    await expect(profile).rejects.toBeInstanceOf(m.StaleAuthError);
    await expect(upload).rejects.toBeInstanceOf(m.StaleAuthError);
  });

  it("업로드: 응답 전에 로그아웃하면 받은 URL을 돌려주지 않는다", async () => {
    const m = await load();
    state.firebaseAuth.currentUser = { uid: "user-a" };
    m.noteAuthUser("user-a");
    const response = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => response.promise));
    state.signOut.mockImplementation(async () => {
      state.firebaseAuth.currentUser = null;
    });

    const upload = m.uploadMultipart("/api/uploads/image", new File(["x"], "a.jpg"), user("user-a"), "url", {
      precompressed: true,
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await m.logout();
    response.resolve(okJson({ url: "https://cdn/a.jpg" }));

    await expect(upload).rejects.toBeInstanceOf(m.StaleAuthError);
  });

  it("경품 이미지: 전송 뒤 로그아웃하고 401이 와도 로그인 유도(ApiError 401)가 아니라 StaleAuthError", async () => {
    const m = await load();
    state.firebaseAuth.currentUser = { uid: "user-a" };
    m.noteAuthUser("user-a");
    const response = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => response.promise));
    state.signOut.mockImplementation(async () => {
      state.firebaseAuth.currentUser = null;
    });

    const request = m.fetchPrizeImageObjectUrl(5, 1, user("user-a"));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await m.logout();
    response.resolve(new Response("expired", { status: 401 }));

    const error = await request.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(m.StaleAuthError);
  });

  it("경품 이미지: 오류 본문을 읽는 사이 계정이 바뀌면 ApiError 401이 아니라 StaleAuthError", async () => {
    const m = await load();
    state.firebaseAuth.currentUser = { uid: "user-a" };
    m.noteAuthUser("user-a");
    const body = deferred<string>();
    const text = vi.fn(() => body.promise);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401, text }) as unknown as Response));

    const request = m.fetchPrizeImageObjectUrl(5, 1, user("user-a"));
    await vi.waitFor(() => expect(text).toHaveBeenCalled());
    state.firebaseAuth.currentUser = { uid: "user-b" };
    body.resolve("expired");

    await expect(request).rejects.toBeInstanceOf(m.StaleAuthError);
  });

  it("apiFetch: 재시도 응답이 401이어도 그 사이 로그아웃했으면 로그인 화면으로 보내지 않는다", async () => {
    const m = await load();
    const redirect = vi.spyOn(await import("@/lib/auth"), "redirectToLogin");
    state.firebaseAuth.currentUser = { uid: "user-a" };
    m.noteAuthUser("user-a");
    const retry = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn()
        .mockResolvedValueOnce(new Response("", { status: 401 }))
        .mockReturnValueOnce(retry.promise),
    );
    state.signOut.mockImplementation(async () => {
      state.firebaseAuth.currentUser = null;
    });

    const request = m.apiFetch("/api/me", { user: user("user-a") });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await m.logout();
    retry.resolve(new Response("", { status: 401 }));

    await expect(request).rejects.toBeInstanceOf(m.StaleAuthError);
    expect(redirect).not.toHaveBeenCalled();
  });
});
