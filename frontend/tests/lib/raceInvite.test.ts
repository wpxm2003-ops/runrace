import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiFetch }));
vi.mock("@/lib/analytics", () => ({ track }));

import { rememberAcquisitionTouch, storedAcquisitionTouch } from "@/lib/acquisition";
import { mapToInternalPath } from "@/lib/deepLink";
import { buildLoginPageUrl, loginReturnPath, prepareOAuthRedirect, safeReturnPath, LOGIN_RETURN_KEY } from "@/lib/authLogin";
import {
  INVITE_TTL_MS,
  captureRaceInvite,
  captureRaceInviteFromLocation,
  isDuelAwaitingOpponent,
  parseRaceInvite,
  raceReturnPath,
  raceShareUrl,
  reportRaceInvite,
  storedRaceInvite,
} from "@/lib/raceInvite";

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
const INVITER = "3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const OTHER = "11111111-2222-4333-8444-555555555555";
const APP = "https://runrace.co.kr";

beforeEach(() => {
  vi.stubGlobal("window", { localStorage: new MemoryStorage() });
  apiFetch.mockReset();
  apiFetch.mockResolvedValue({ recorded: true });
  track.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("초대 링크 만들기", () => {
  it("로그인한 사람이 공유하면 보낸 사람을 붙이고, 모르면 표시 없이 만든다", () => {
    expect(raceShareUrl(APP, 12, INVITER.toUpperCase())).toBe(`${APP}/api/share/challenges/12?inv=${INVITER}`);
    expect(raceShareUrl(APP, 12, null)).toBe(`${APP}/api/share/challenges/12`);
    expect(raceShareUrl(APP, 12, "not-an-id")).toBe(`${APP}/api/share/challenges/12`);
  });

  it("로그인 뒤 돌아올 경로에 초대를 싣는다", () => {
    expect(raceReturnPath(12, INVITER)).toBe(`/challenges/12?inv=${INVITER}`);
    expect(raceReturnPath(12, undefined)).toBe("/challenges/12");
  });

  it("앱 링크의 초대자, 언어, UTM을 실제 상세 주소로 넘긴다", () => {
    const query = `inv=${INVITER}&lang=ja&utm_source=invite&x=1`;
    expect(raceShareUrl(APP, 12, INVITER, "ja")).toBe(`${APP}/api/share/challenges/12?inv=${INVITER}&lang=ja`);
    expect(raceShareUrl(APP, 12, null, "ko")).toBe(`${APP}/api/share/challenges/12?lang=ko`);
    expect(mapToInternalPath("/api/share/challenges/12", `?${query}`, "#race")).toBe(`/challenges/12?${query}#race`);
    expect(mapToInternalPath("/api/share/challenges/12", "?inv=bad&lang=en")).toBe("/challenges/12?lang=en");
    expect(mapToInternalPath("/api/share/challenges/12", "")).toBe("/challenges/12");
    expect(mapToInternalPath("/api/share/challenges/12/", "")).toBe("/challenges/12");
    expect(mapToInternalPath("/api/share/challenges/12.html", "")).toBe("/challenges/12");
    expect(mapToInternalPath("/api/share/challenges/12/og", "")).toBe("/challenges/12");
    expect(mapToInternalPath("/api/share/challenges/12abc", "")).toBe("/api/share/challenges/12abc");
  });

  it("외부 브라우저에 초대를 전달하고 OAuth 복귀에도 선택한 언어와 전체 목적지를 남긴다", () => {
    vi.stubGlobal("window", { location: new URL(APP) });
    const session = new MemoryStorage();
    vi.stubGlobal("sessionStorage", session);
    const path = raceReturnPath(12, INVITER, "?lang=ja&utm_campaign=weekend%20race", "#race");
    const login = new URL(buildLoginPageUrl(path, "ja"));
    expect(login.searchParams.get("lang")).toBe("ja");
    expect(parseRaceInvite(login.href)).toEqual({ inviterId: INVITER, challengeId: 12 });
    const returnTo = loginReturnPath(login.searchParams.get("return"), "en");
    prepareOAuthRedirect(returnTo);
    expect(session.getItem(LOGIN_RETURN_KEY)).toBe(`/challenges/12?lang=en&utm_campaign=weekend+race&inv=${INVITER}#race`);
  });

  it("점 구간·인코딩·역슬래시로 외부 호스트가 되는 복귀 경로는 홈으로 바꾼다", () => {
    const attacks = [
      "/.//evil.com?lang=ko",
      "/..//evil.com?lang=ko",
      "/%2e//evil.com?lang=ko",
      "/%2E%2E//evil.com?lang=ko",
      "/./\\evil.com?lang=ko",
      "/.\\/evil.com?lang=ko",
      "/.\\\\evil.com?lang=ko",
      "/.//evil.com",
      "//evil.com",
      "/\\evil.com",
      "/\t/evil.com",
    ];
    for (const raw of attacks) {
      for (const locale of [undefined, "en", "ko"] as const) {
        const path = loginReturnPath(raw, locale);
        const resolved = new URL(path, APP);
        expect(resolved.origin, `${raw} (${locale})`).toBe(new URL(APP).origin);
        expect(resolved.pathname.startsWith("//"), `${raw} (${locale})`).toBe(false);
      }
      expect(safeReturnPath(raw), raw).toBe("/");
    }
    expect(safeReturnPath("/challenges/12?lang=ko#race")).toBe("/challenges/12?lang=ko#race");
    expect(loginReturnPath("/challenges/12?lang=ko", "en")).toBe("/challenges/12?lang=en");
  });
});

describe("초대 링크 읽기", () => {
  it("레이스 상세·공유 미리보기 주소에서 읽는다", () => {
    expect(parseRaceInvite(`${APP}/challenges/12?inv=${INVITER}`)).toEqual({ inviterId: INVITER, challengeId: 12 });
    expect(parseRaceInvite(`${APP}/challenges/12/?inv=${INVITER.toUpperCase()}`)).toEqual({
      inviterId: INVITER,
      challengeId: 12,
    });
    expect(parseRaceInvite(`${APP}/api/share/challenges/12?inv=${INVITER}`)).toEqual({
      inviterId: INVITER,
      challengeId: 12,
    });
  });

  it("다른 브라우저로 이어 가는 로그인 화면 주소의 돌아갈 경로에서도 읽는다", () => {
    const ret = encodeURIComponent(`/challenges/12?inv=${INVITER}`);
    expect(parseRaceInvite(`${APP}/login?return=${ret}`)).toEqual({ inviterId: INVITER, challengeId: 12 });
    // 바깥 주소로 돌아가는 값·이중 로그인 경로는 읽지 않는다.
    expect(parseRaceInvite(`${APP}/login?return=${encodeURIComponent(`//evil.com/challenges/12?inv=${INVITER}`)}`)).toBeNull();
    const nested = encodeURIComponent(`/login?return=${ret}`);
    expect(parseRaceInvite(`${APP}/login?return=${nested}`)).toBeNull();
  });

  it("레이스가 아니거나 초대자 값이 형식이 아니면 무시한다", () => {
    expect(parseRaceInvite(`${APP}/challenges/12`)).toBeNull();
    expect(parseRaceInvite(`${APP}/challenges/12/edit?inv=${INVITER}`)).toBeNull();
    expect(parseRaceInvite(`${APP}/crew/12?inv=${INVITER}`)).toBeNull();
    expect(parseRaceInvite(`${APP}/challenges/12?inv=1-1-1-1-1`)).toBeNull();
    expect(parseRaceInvite(`${APP}/challenges/0?inv=${INVITER}`)).toBeNull();
  });
});

describe("초대 보관", () => {
  it("초대를 보관하고 가입 경로를 source=invite, campaign=race:<id>로 남긴다", () => {
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "runrace.co.kr", T0);

    expect(storedRaceInvite(T0)).toEqual({ inviterId: INVITER, challengeId: 12 });
    expect(storedAcquisitionTouch()).toEqual({ source: "invite", campaign: "race:12", capturedAt: T0 });
    expect(track).toHaveBeenCalledWith("race_invite_opened", { challengeId: 12 });
  });

  it("부팅 때 직접 유입·바깥 referrer만 먼저 보관돼도 초대 유입으로 바꾸고 referrer 도메인은 잇는다", () => {
    rememberAcquisitionTouch({ referrerDomain: "talk.kakao.com" }, T0);
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "runrace.co.kr", T0 + 1);

    expect(storedAcquisitionTouch()).toEqual({
      source: "invite",
      campaign: "race:12",
      referrerDomain: "talk.kakao.com",
      capturedAt: T0 + 1,
    });
  });

  it("먼저 온 UTM 출처(커뮤니티 글)는 첫 방문 우선대로 두고, 초대자는 따로 남긴다", () => {
    rememberAcquisitionTouch({ source: "blind", medium: "community" }, T0);
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "runrace.co.kr", T0 + 1);

    expect(storedAcquisitionTouch()?.source).toBe("blind");
    expect(storedRaceInvite(T0 + 1)?.inviterId).toBe(INVITER);
  });

  it("같은 링크를 다시 열면 열람 이벤트를 다시 보내지 않고, 다른 링크면 마지막 링크로 바꾼다", () => {
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "", T0);
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "", T0 + 1);
    expect(track).toHaveBeenCalledTimes(1);

    captureRaceInvite(`${APP}/challenges/30?inv=${OTHER}`, "", "", T0 + 2);
    expect(storedRaceInvite(T0 + 2)).toEqual({ inviterId: OTHER, challengeId: 30 });
  });

  it("30일이 지난 초대는 쓰지 않는다", () => {
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "", T0);
    expect(storedRaceInvite(T0 + INVITE_TTL_MS + 1)).toBeNull();
  });

  it("현재 페이지 주소로 보관한다", () => {
    vi.stubGlobal("window", {
      localStorage: new MemoryStorage(),
      location: { href: `${APP}/challenges/12?inv=${INVITER}`, hostname: "runrace.co.kr" },
    });
    vi.stubGlobal("document", { referrer: "" });

    expect(captureRaceInviteFromLocation(T0)).toEqual({ inviterId: INVITER, challengeId: 12 });
  });
});

describe("초대 보고", () => {
  it("로그인하면 보관한 초대를 한 번 보내고 지운다", async () => {
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "", T0);

    await reportRaceInvite(user("u1"), T0);
    await reportRaceInvite(user("u1"), T0);

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith("/api/me/invite", {
      method: "POST",
      user: user("u1"),
      body: { inviterId: INVITER, challengeId: 12 },
      redirectOn401: false,
    });
    expect(storedRaceInvite(T0)).toBeNull();
    expect(track).toHaveBeenCalledWith("race_invite_signup", { challengeId: 12 });
  });

  it("서버가 거절해도(기존 회원·자기 초대·중복) 지운다", async () => {
    apiFetch.mockResolvedValue({ recorded: false });
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "", T0);

    await reportRaceInvite(user("u1"), T0);

    expect(storedRaceInvite(T0)).toBeNull();
    expect(track).not.toHaveBeenCalledWith("race_invite_signup", expect.anything());
  });

  it("전송이 실패하면 남겨 두고 다음에 다시 보낸다", async () => {
    apiFetch.mockRejectedValueOnce(new Error("network"));
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "", T0);

    await reportRaceInvite(user("u1"), T0);
    expect(storedRaceInvite(T0)).not.toBeNull();

    await reportRaceInvite(user("u1"), T0);
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(storedRaceInvite(T0)).toBeNull();
  });

  it("보관한 초대가 없으면 보내지 않는다", async () => {
    await reportRaceInvite(user("u1"), T0);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("동시에 두 번 불러도 한 번만 보낸다", async () => {
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "", T0);

    await Promise.all([reportRaceInvite(user("u1"), T0), reportRaceInvite(user("u1"), T0)]);

    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("A 진행 중 B를 거쳐 A가 다시 보내면, 처음 A가 끝나도 두 번째 A 요청 자리를 지우지 않는다", async () => {
    captureRaceInvite(`${APP}/challenges/12?inv=${INVITER}`, "", "", T0);
    const pending: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
    apiFetch.mockImplementation(
      () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    );

    const firstA = reportRaceInvite(user("u1"), T0);
    void reportRaceInvite(user("u2"), T0);
    const secondA = reportRaceInvite(user("u1"), T0);
    expect(apiFetch).toHaveBeenCalledTimes(3);

    // 계정 전환으로 처음 A 요청은 멈춘다(StaleAuthError).
    pending[0].reject(new Error("stale"));
    await firstA;

    // 두 번째 A 요청이 아직 진행 중이면 세 번째 호출은 그 요청을 기다린다.
    expect(reportRaceInvite(user("u1"), T0)).toBe(secondA);
    expect(apiFetch).toHaveBeenCalledTimes(3);

    pending[1].resolve({ recorded: false });
    pending[2].resolve({ recorded: false });
    await secondA;
  });
});

describe("1:1 대결 신청 카드", () => {
  const future = new Date(T0 + 86_400_000).toISOString();
  const past = new Date(T0 - 60_000).toISOString();

  it("정원 2명·참가 1명·시작 전·일반 레이스일 때만 띄운다", () => {
    expect(isDuelAwaitingOpponent({ maxMembers: 2, startAt: future, crew: false, memberCount: 1 }, T0)).toBe(true);
    expect(isDuelAwaitingOpponent({ maxMembers: 2, startAt: future, crew: false }, T0)).toBe(true);
    expect(isDuelAwaitingOpponent({ maxMembers: 2, startAt: future, crew: false, memberCount: 2 }, T0)).toBe(false);
    expect(isDuelAwaitingOpponent({ maxMembers: 10, startAt: future, crew: false, memberCount: 1 }, T0)).toBe(false);
    expect(isDuelAwaitingOpponent({ maxMembers: 2, startAt: future, crew: true, memberCount: 1 }, T0)).toBe(false);
    expect(isDuelAwaitingOpponent({ maxMembers: 2, startAt: past, crew: false, memberCount: 1 }, T0)).toBe(false);
    expect(isDuelAwaitingOpponent({ maxMembers: 2, startAt: "bad", crew: false, memberCount: 1 }, T0)).toBe(false);
  });
});
