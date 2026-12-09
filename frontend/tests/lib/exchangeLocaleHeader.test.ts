// @vitest-environment jsdom
import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase", () => ({ auth: { currentUser: { uid: "user-a" } } }));
vi.mock("@/lib/auth", () => ({ redirectToLogin: vi.fn() }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

import { exchangeFirebaseTokenForJwt, UI_LOCALE_HEADER } from "@/lib/api/client";

const user = { uid: "user-a", getIdToken: vi.fn(async () => "firebase-token") } as unknown as User;

function sentHeaders(fetchMock: ReturnType<typeof vi.fn>): Record<string, string> {
  return (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("토큰 교환은 지금 화면 언어를 보낸다(처음 가입 때 닉네임·언어용)", () => {
  async function exchangeAndGetHeaders() {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await exchangeFirebaseTokenForJwt(user);
    return sentHeaders(fetchMock);
  }

  it("사용자가 고른 언어를 보낸다", async () => {
    localStorage.setItem("runrace_locale", "ko");
    expect((await exchangeAndGetHeaders())[UI_LOCALE_HEADER]).toBe("ko");
  });

  it("언어 경로로 들어왔으면 그 언어를 보낸다", async () => {
    window.history.replaceState(null, "", "/ja/guides");
    expect((await exchangeAndGetHeaders())[UI_LOCALE_HEADER]).toBe("ja");
  });

  it("기기 언어가 지원 언어가 아니면 영어를 보낸다", async () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["de-DE"]);
    expect((await exchangeAndGetHeaders())[UI_LOCALE_HEADER]).toBe("en");
  });
});
