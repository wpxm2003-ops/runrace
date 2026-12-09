// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { User } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportRow } from "@/lib/healthConnectImport";
import { ko } from "@/lib/i18n/locales/ko";

const mocks = vi.hoisted(() => ({
  loadImportRows: vi.fn(),
  canRead: true,
  signOut: vi.fn(async () => {}),
}));

vi.mock("@/lib/i18n", () => ({ useLocale: () => ({ t: ko, locale: "ko" }) }));
vi.mock("@/app/_components/healthConnect/useHealthConnectState", () => ({
  useHealthConnectState: () => ({ canRead: mocks.canRead }),
}));
vi.mock("@/app/_components/healthConnect/loadImportRows", () => ({ loadImportRows: mocks.loadImportRows }));
vi.mock("@/app/_components/healthConnect/HealthConnectImportSheet", () => ({ HealthConnectImportSheet: () => null }));
// logout 경로용
vi.mock("@/lib/api/errors", () => ({ reportClientError: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));
vi.mock("firebase/auth", () => ({ signOut: mocks.signOut }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn(), pushBackInterceptor: () => () => {} }));
vi.mock("@/lib/AuthProvider", () => ({ AUTH_HINT_KEY: "runrace_auth_hint" }));

import { HealthConnectImportBanner } from "@/app/_components/healthConnect/HealthConnectImportBanner";
import { logout } from "@/lib/auth";
import { BANNER_ROWS_TTL_MS, clearBannerRowsCache } from "@/lib/healthConnectBannerCache";
import { addDismissed, setHealthConnectLinked, setLastSyncedAt } from "@/lib/healthConnectImport";

const u1 = { uid: "u1" } as User;
const u2 = { uid: "u2" } as User;

function row(id: string): ImportRow {
  return { key: `com.app\n${id}`, status: "new" } as unknown as ImportRow;
}

async function mount(user: User, strict = false) {
  const el = <HealthConnectImportBanner user={user} />;
  const result = render(strict ? <StrictMode>{el}</StrictMode> : el);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return result;
}

const bannerText = (n: number) => ko.hc_banner(n);

beforeEach(() => {
  clearBannerRowsCache();
  localStorage.clear();
  mocks.loadImportRows.mockReset();
  mocks.loadImportRows.mockResolvedValue([row("a"), row("b")]);
  mocks.canRead = true;
  setHealthConnectLinked("u1", true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Health Connect 배너 목록 캐시(메모리 전용)", () => {
  it("60초 안에 다시 들어오면 다시 읽지 않는다(StrictMode 이중 effect도 한 번)", async () => {
    const first = await mount(u1, true);
    expect(screen.getByText(bannerText(2))).toBeTruthy();
    first.unmount();

    await mount(u1);
    expect(screen.getByText(bannerText(2))).toBeTruthy();
    expect(mocks.loadImportRows).toHaveBeenCalledTimes(1);
  });

  it("60초가 지나면 다시 읽는다", async () => {
    const now = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(now);
    (await mount(u1)).unmount();
    spy.mockReturnValue(now + BANNER_ROWS_TTL_MS + 1);
    await mount(u1);
    expect(mocks.loadImportRows).toHaveBeenCalledTimes(2);
  });

  it("실패는 담지 않는다 — 다음 진입에 다시 읽는다", async () => {
    mocks.loadImportRows.mockRejectedValueOnce(new Error("hc"));
    (await mount(u1)).unmount();
    await mount(u1);
    expect(mocks.loadImportRows).toHaveBeenCalledTimes(2);
    expect(screen.getByText(bannerText(2))).toBeTruthy();
  });

  it.each([
    ["마지막 확인 시각 저장", () => setLastSyncedAt("u1", new Date())],
    ["숨기기", () => addDismissed("u1", ["com.app\na"])],
    ["연결 켜기", () => setHealthConnectLinked("u1", true)],
    ["로그아웃", () => logout()],
    [
      "앱이 백그라운드로 감(워치·건강 앱 동기화로 새 운동이 들어올 수 있다)",
      () => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      },
    ],
  ])("%s 뒤에는 다시 읽는다", async (_name, invalidate) => {
    (await mount(u1)).unmount();
    await act(async () => {
      await invalidate();
    });
    setHealthConnectLinked("u1", true); // 로그아웃이 연결 상태를 건드리지 않아도 같은 조건으로 맞춘다
    mocks.loadImportRows.mockClear();
    await mount(u1);
    expect(mocks.loadImportRows).toHaveBeenCalledTimes(1);
  });

  it("다른 사용자는 앞 사용자의 목록을 보지 않는다", async () => {
    (await mount(u1)).unmount();
    setHealthConnectLinked("u2", true);
    mocks.loadImportRows.mockResolvedValue([]);
    // 연결 켜기는 캐시를 비우므로 u1 목록을 다시 담아 둔다.
    mocks.loadImportRows.mockResolvedValueOnce([row("a"), row("b")]);
    (await mount(u1)).unmount();
    mocks.loadImportRows.mockClear();

    await mount(u2);
    expect(mocks.loadImportRows).toHaveBeenCalledTimes(1);
    expect(mocks.loadImportRows.mock.calls[0][0]).toBe(u2);
    expect(screen.queryByText(bannerText(2))).toBeNull();
  });

  it("연결이 꺼졌거나 읽을 수 없으면 캐시가 있어도 배너를 띄우지 않는다", async () => {
    (await mount(u1)).unmount();
    mocks.canRead = false;
    (await mount(u1)).unmount();
    expect(screen.queryByText(bannerText(2))).toBeNull();

    mocks.canRead = true;
    localStorage.clear(); // 연결 표시만 지운다(캐시는 그대로)
    await mount(u1);
    expect(screen.queryByText(bannerText(2))).toBeNull();
    expect(mocks.loadImportRows).toHaveBeenCalledTimes(1);
  });

  it("읽은 목록은 기기 저장소에 남지 않는다", async () => {
    const before = Object.keys(localStorage).sort();
    await mount(u1);
    expect(screen.getByText(bannerText(2))).toBeTruthy();
    expect(Object.keys(localStorage).sort()).toEqual(before);
    for (const k of Object.keys(localStorage)) {
      expect(localStorage.getItem(k) ?? "").not.toContain("com.app");
    }
  });
});
