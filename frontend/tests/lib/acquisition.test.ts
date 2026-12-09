import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiFetch }));

import {
  TOUCH_TTL_MS,
  captureAcquisitionFromLocation,
  captureAcquisitionFromUrl,
  parseAcquisition,
  rememberAcquisitionTouch,
  reportAcquisition,
  storedAcquisitionTouch,
} from "@/lib/acquisition";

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

const user = (uid: string) => ({ uid }) as unknown as User;
const T0 = Date.UTC(2026, 11, 4, 3, 0);
const OWN = "runrace.co.kr";

function visit(href: string, referrer = "", now = T0) {
  vi.stubGlobal("window", {
    localStorage: (globalThis as { __ls?: MemoryStorage }).__ls,
    location: { href, hostname: new URL(href).hostname },
  });
  vi.stubGlobal("document", { referrer });
  captureAcquisitionFromLocation(now);
}

beforeEach(() => {
  const ls = new MemoryStorage();
  (globalThis as { __ls?: MemoryStorage }).__ls = ls;
  vi.stubGlobal("window", { localStorage: ls });
  apiFetch.mockReset();
  apiFetch.mockResolvedValue({ recorded: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("주소·referrer 해석", () => {
  it("UTM 세 값을 읽고 source·medium은 소문자로 맞춘다", () => {
    expect(
      parseAcquisition(
        "https://runrace.co.kr/?utm_source=Blind&utm_medium=Community&utm_campaign=Launch_12",
        "",
        OWN,
      ),
    ).toEqual({ source: "blind", medium: "community", campaign: "Launch_12" });
  });

  it("대결 초대 같은 앱 내부 출처도 같은 칸으로 읽는다", () => {
    expect(
      parseAcquisition("https://runrace.co.kr/challenges/12?utm_source=invite&utm_campaign=race%3A12", "", OWN),
    ).toEqual({ source: "invite", campaign: "race:12" });
  });

  it("바깥 referrer는 전체 주소가 아니라 도메인만 남긴다(www. 제외)", () => {
    expect(parseAcquisition("https://runrace.co.kr/", "https://www.Google.com/search?q=러닝", OWN)).toEqual({
      referrerDomain: "google.com",
    });
  });

  it("우리 사이트 안 이동과 로그인 중계 사이트는 referrer로 치지 않는다", () => {
    expect(parseAcquisition("https://runrace.co.kr/", "https://www.runrace.co.kr/records", OWN)).toEqual({});
    expect(parseAcquisition("https://runrace.co.kr/", "https://kauth.kakao.com/", OWN)).toEqual({});
    expect(parseAcquisition("https://runrace.co.kr/", "https://accounts.google.com/", OWN)).toEqual({});
    expect(parseAcquisition("https://runrace.co.kr/", "https://runrace-app.firebaseapp.com/", OWN)).toEqual({});
  });

  it("빈 값·제어 문자만 있는 값·잘못된 주소는 버린다", () => {
    expect(parseAcquisition("https://runrace.co.kr/?utm_source=%20%20&utm_medium=%E2%80%8B", "", OWN)).toEqual({});
    expect(parseAcquisition("not a url", "also bad", OWN)).toEqual({});
  });

  it("긴 값은 자른다", () => {
    const long = "a".repeat(300);
    const parsed = parseAcquisition(`https://runrace.co.kr/?utm_source=${long}&utm_campaign=${long}`, "", OWN);
    expect(parsed.source).toHaveLength(100);
    expect(parsed.campaign).toHaveLength(150);
  });
});

describe("첫 방문 보관", () => {
  it("첫 방문 값을 남기고 다음 방문으로 덮지 않는다", () => {
    visit("https://runrace.co.kr/?utm_source=blind&utm_medium=community");
    visit("https://runrace.co.kr/?utm_source=dcinside", "", T0 + 1000);

    expect(storedAcquisitionTouch()).toEqual({ source: "blind", medium: "community", capturedAt: T0 });
  });

  it("직접 유입으로 먼저 왔어도 나중에 출처 있는 방문이 오면 그 값으로 바꾼다", () => {
    visit("https://runrace.co.kr/");
    expect(storedAcquisitionTouch()).toEqual({ capturedAt: T0 });

    visit("https://runrace.co.kr/", "https://m.blog.naver.com/x", T0 + 1000);
    expect(storedAcquisitionTouch()).toEqual({ referrerDomain: "m.blog.naver.com", capturedAt: T0 + 1000 });
  });

  it("30일이 지난 값은 새 방문으로 바꾼다", () => {
    visit("https://runrace.co.kr/?utm_source=blind");
    visit("https://runrace.co.kr/?utm_source=dcinside", "", T0 + TOUCH_TTL_MS + 1);

    expect(storedAcquisitionTouch()?.source).toBe("dcinside");
  });

  it("앱 링크로 열린 주소의 UTM을 보관하고, UTM 없는 앱 링크는 무시한다", () => {
    captureAcquisitionFromUrl("https://runrace.co.kr/kakao/callback?code=abc", T0);
    expect(storedAcquisitionTouch()).toBeNull();

    captureAcquisitionFromUrl("https://runrace.co.kr/challenges/3?utm_source=invite&utm_campaign=race:3", T0);
    expect(storedAcquisitionTouch()).toEqual({ source: "invite", campaign: "race:3", capturedAt: T0 });
  });

  it("코드에서 직접 남긴 출처도 같은 규칙을 따른다", () => {
    expect(rememberAcquisitionTouch({ source: "Invite", campaign: "race:9" }, T0)).toBe(true);
    expect(rememberAcquisitionTouch({ source: "blind" }, T0 + 1)).toBe(false);
    expect(storedAcquisitionTouch()).toEqual({ source: "invite", campaign: "race:9", capturedAt: T0 });
  });
});

describe("가입 경로 보고", () => {
  it("보관한 값을 보내고, 401이어도 로그인 화면으로 보내지 않는다", async () => {
    visit("https://runrace.co.kr/?utm_source=blind&utm_medium=community&utm_campaign=c1", "https://teamblind.com/");

    await reportAcquisition(user("u1"));

    expect(apiFetch).toHaveBeenCalledWith("/api/me/acquisition", {
      method: "POST",
      user: user("u1"),
      body: { source: "blind", medium: "community", campaign: "c1", referrerDomain: "teamblind.com" },
      redirectOn401: false,
    });
    // 보낸 값은 지운다
    expect(storedAcquisitionTouch()).toBeNull();
  });

  it("직접 유입도 빈 값으로 보내 서버가 직접 유입으로 기록하게 한다", async () => {
    visit("https://runrace.co.kr/");

    await reportAcquisition(user("u1"));

    expect(apiFetch).toHaveBeenCalledWith(
      "/api/me/acquisition",
      expect.objectContaining({
        body: { source: undefined, medium: undefined, campaign: undefined, referrerDomain: undefined },
      }),
    );
  });

  it("같은 계정은 한 번만 보낸다(다음 부팅에 다시 보관돼도)", async () => {
    visit("https://runrace.co.kr/?utm_source=blind");
    await reportAcquisition(user("u1"));
    visit("https://runrace.co.kr/", "", T0 + 1000);
    await reportAcquisition(user("u1"));

    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("다른 계정으로 로그인하면 그 계정으로 다시 보낸다(기존 회원 여부는 서버가 판단)", async () => {
    visit("https://runrace.co.kr/?utm_source=blind");
    await reportAcquisition(user("u1"));
    visit("https://runrace.co.kr/", "", T0 + 1000);
    await reportAcquisition(user("u2"));

    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it("보관한 값이 없으면 보내지 않는다", async () => {
    await reportAcquisition(user("u1"));
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("실패하면 값을 남겨 다음 부팅 때 다시 보낸다", async () => {
    visit("https://runrace.co.kr/?utm_source=blind");
    apiFetch.mockRejectedValueOnce(new Error("network"));

    await reportAcquisition(user("u1"));
    expect(storedAcquisitionTouch()?.source).toBe("blind");

    await reportAcquisition(user("u1"));
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(storedAcquisitionTouch()).toBeNull();
  });

  it("A 진행 중 B를 거쳐 A가 다시 보내면, 처음 A가 끝나도 두 번째 A 요청 자리를 지우지 않는다", async () => {
    visit("https://runrace.co.kr/?utm_source=blind");
    const pending: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
    apiFetch.mockImplementation(
      () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    );

    const firstA = reportAcquisition(user("u1"));
    void reportAcquisition(user("u2"));
    const secondA = reportAcquisition(user("u1"));
    expect(apiFetch).toHaveBeenCalledTimes(3);

    // 계정 전환으로 처음 A 요청은 멈춘다(StaleAuthError).
    pending[0].reject(new Error("stale"));
    await firstA;

    // 두 번째 A 요청이 아직 진행 중이면 세 번째 호출은 그 요청을 기다린다.
    expect(reportAcquisition(user("u1"))).toBe(secondA);
    expect(apiFetch).toHaveBeenCalledTimes(3);

    pending[1].resolve({});
    pending[2].resolve({});
    await secondA;
  });

  it("동시에 여러 번 불러도 한 번만 보낸다", async () => {
    visit("https://runrace.co.kr/?utm_source=blind");

    await Promise.all([reportAcquisition(user("u1")), reportAcquisition(user("u1"))]);

    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});
