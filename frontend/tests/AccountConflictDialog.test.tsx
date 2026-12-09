// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ko } from "@/lib/i18n/locales/ko";
import { ApiError } from "@/lib/api/apiError";

const mocks = vi.hoisted(() => ({
  firebaseAuth: { currentUser: null as { uid: string } | null },
  logout: vi.fn(),
  exchange: vi.fn(),
  completeKakaoNewAccount: vi.fn(),
  cancelKakaoPendingSignup: vi.fn(),
  navigate: vi.fn(),
  markLoggedIn: vi.fn(),
  track: vi.fn(),
  backHandlers: [] as Array<() => void>,
}));

vi.mock("@/lib/firebase", () => ({ auth: mocks.firebaseAuth }));
vi.mock("@/lib/auth", () => ({ logout: mocks.logout }));
vi.mock("@/lib/api/client", () => ({ exchangeFirebaseTokenForJwt: mocks.exchange }));
vi.mock("@/lib/kakaoAuth", () => ({
  completeKakaoNewAccount: mocks.completeKakaoNewAccount,
  cancelKakaoPendingSignup: mocks.cancelKakaoPendingSignup,
}));
vi.mock("@/lib/nativeNav", () => ({
  nativeNavigate: mocks.navigate,
  pushBackInterceptor: (fn: () => void) => {
    mocks.backHandlers.push(fn);
    return () => {
      mocks.backHandlers = mocks.backHandlers.filter((h) => h !== fn);
    };
  },
}));
vi.mock("@/lib/AuthProvider", () => ({ markLoggedIn: mocks.markLoggedIn }));
vi.mock("@/lib/analytics", () => ({ track: mocks.track, setAnalyticsUser: vi.fn() }));
vi.mock("@/lib/i18n", () => ({ useLocale: () => ({ t: ko, locale: "ko" }) }));

import { AccountConflictDialog } from "@/app/_components/AccountConflictDialog";
import { clearAccountConflict, getAccountConflict, showAccountConflict } from "@/lib/accountConflict";

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.backHandlers = [];
  mocks.firebaseAuth.currentUser = null;
  clearAccountConflict();
});

afterEach(() => {
  cleanup();
  clearAccountConflict();
});

describe("같은 이메일 안내 창", () => {
  it("안내가 없으면 아무것도 그리지 않는다", () => {
    render(<AccountConflictDialog />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("기존 방식 이름을 넣은 문구와 두 버튼을 보여 준다", async () => {
    render(<AccountConflictDialog />);
    act(() => showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/my" }));

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText(
      "이 이메일로 카카오 로그인 계정이 이미 있어요. 계속하면 새 계정이 만들어져요.")).toBeTruthy();
    expect(screen.getByRole("button", { name: ko.account_conflict_use_original })).toBeTruthy();
    expect(screen.getByRole("button", { name: ko.account_conflict_create_new })).toBeTruthy();
  });

  describe("구글(Firebase) 로그인", () => {
    beforeEach(() => {
      mocks.firebaseAuth.currentUser = { uid: "google-uid" };
    });

    it("원래 방법 — Firebase 로그아웃 뒤 카카오 버튼을 강조한 로그인 화면으로", async () => {
      mocks.logout.mockResolvedValue("done");
      render(<AccountConflictDialog />);
      act(() => showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/races/7" }));

      fireEvent.click(screen.getByRole("button", { name: ko.account_conflict_use_original }));
      await settle();

      expect(mocks.logout).toHaveBeenCalledWith({ redirectTo: "/login?highlight=kakao&return=%2Fraces%2F7" });
      expect(mocks.exchange).not.toHaveBeenCalled();
      expect(getAccountConflict()).toBeNull();
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("원래 방법 — 로그아웃이 실패하면 창을 닫지 않고 오류를 보여 준다", async () => {
      mocks.logout.mockResolvedValue("failed");
      render(<AccountConflictDialog />);
      act(() => showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/" }));

      fireEvent.click(screen.getByRole("button", { name: ko.account_conflict_use_original }));
      await settle();

      expect(screen.getByRole("alert").textContent).toBe(ko.account_conflict_failed);
      expect(getAccountConflict()).not.toBeNull();
    });

    it("새 계정 — 표시를 붙여 다시 교환하고 돌아갈 곳으로 이동한다", async () => {
      mocks.exchange.mockResolvedValue(undefined);
      render(<AccountConflictDialog />);
      act(() => showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/races/7" }));

      fireEvent.click(screen.getByRole("button", { name: ko.account_conflict_create_new }));
      await settle();

      expect(mocks.exchange).toHaveBeenCalledWith(
        mocks.firebaseAuth.currentUser, false, undefined, { createNewAccount: true });
      expect(mocks.markLoggedIn).toHaveBeenCalled();
      expect(mocks.track).toHaveBeenCalledWith("sign_up", { method: "google" });
      expect(mocks.navigate).toHaveBeenCalledWith("/races/7", { replace: true });
      expect(mocks.logout).not.toHaveBeenCalled();
      expect(getAccountConflict()).toBeNull();
    });

    it("앱 백 — 로그아웃이 실패하면 창과 백 가로채기가 남고, 다시 백을 누르면 다시 시도한다", async () => {
      mocks.logout.mockResolvedValueOnce("failed").mockResolvedValueOnce("done");
      render(<AccountConflictDialog />);
      act(() => showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/" }));

      await act(async () => {
        mocks.backHandlers.at(-1)?.();
      });
      await settle();
      expect(screen.getByRole("alert").textContent).toBe(ko.account_conflict_failed);
      // 인터셉터가 그대로라 다음 백도 아래 화면이 아니라 이 창이 받는다.
      expect(mocks.backHandlers).toHaveLength(1);

      await act(async () => {
        mocks.backHandlers.at(-1)?.();
      });
      await settle();
      expect(mocks.logout).toHaveBeenCalledTimes(2);
      expect(mocks.navigate).not.toHaveBeenCalled();
      expect(getAccountConflict()).toBeNull();
    });

    it("앱 백 — 진행 중에 빠르게 두 번 눌러도 로그아웃은 한 번만 한다", async () => {
      let finish!: (v: string) => void;
      mocks.logout.mockReturnValue(new Promise((res) => (finish = res)));
      render(<AccountConflictDialog />);
      act(() => showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/" }));

      // 리렌더 전에 같은 렌더의 onBack이 두 번 불리는 경우
      await act(async () => {
        mocks.backHandlers.at(-1)?.();
        mocks.backHandlers.at(-1)?.();
      });
      await act(async () => {
        mocks.backHandlers.at(-1)?.();
      });
      expect(mocks.logout).toHaveBeenCalledTimes(1);

      await act(async () => finish("done"));
      await settle();
      expect(mocks.logout).toHaveBeenCalledTimes(1);
    });

    it("새 계정 — 실패하면 창을 유지하고 다시 시도할 수 있다", async () => {
      mocks.exchange.mockRejectedValueOnce(new ApiError(500, "API 500: x"));
      render(<AccountConflictDialog />);
      act(() => showAccountConflict({ kind: "firebase", providers: ["kakao"], returnTo: "/" }));

      fireEvent.click(screen.getByRole("button", { name: ko.account_conflict_create_new }));
      await settle();

      expect(screen.getByRole("alert").textContent).toBe(ko.account_conflict_failed);
      expect(mocks.navigate).not.toHaveBeenCalled();
      expect(getAccountConflict()).not.toBeNull();
    });
  });

  describe("카카오 로그인(보류 가입 토큰)", () => {
    const conflict = {
      kind: "kakao" as const,
      providers: ["google"],
      returnTo: "/",
      pendingSignupToken: "pending-token",
    };

    it("원래 방법 — 보류 가입을 버리고 구글 버튼을 강조한 로그인 화면으로", async () => {
      mocks.cancelKakaoPendingSignup.mockResolvedValue(undefined);
      render(<AccountConflictDialog />);
      act(() => showAccountConflict(conflict));

      fireEvent.click(screen.getByRole("button", { name: ko.account_conflict_use_original }));
      await settle();

      expect(mocks.cancelKakaoPendingSignup).toHaveBeenCalledWith("pending-token");
      expect(mocks.logout).not.toHaveBeenCalled();
      expect(mocks.navigate).toHaveBeenCalledWith("/login?highlight=google", { replace: true });
      expect(getAccountConflict()).toBeNull();
    });

    it("새 계정 — 보류 가입 토큰으로 잇는다", async () => {
      mocks.completeKakaoNewAccount.mockResolvedValue(undefined);
      render(<AccountConflictDialog />);
      act(() => showAccountConflict(conflict));

      fireEvent.click(screen.getByRole("button", { name: ko.account_conflict_create_new }));
      await settle();

      expect(mocks.completeKakaoNewAccount).toHaveBeenCalledWith("pending-token");
      expect(mocks.track).toHaveBeenCalledWith("sign_up", { method: "kakao" });
      expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true });
    });

    it("새 계정 — 토큰이 만료됐으면 만료 안내를 보여 준다", async () => {
      mocks.completeKakaoNewAccount.mockRejectedValue(
        new ApiError(400, 'API 400: {"error":"pending_signup_invalid"}'));
      render(<AccountConflictDialog />);
      act(() => showAccountConflict(conflict));

      fireEvent.click(screen.getByRole("button", { name: ko.account_conflict_create_new }));
      await settle();

      expect(screen.getByRole("alert").textContent).toBe(ko.account_conflict_expired);
    });

    it("앱 백 — 보류 가입 폐기가 진행 중이면 연달은 백에도 한 번만 부른다", async () => {
      let finish!: () => void;
      mocks.cancelKakaoPendingSignup.mockReturnValue(new Promise<void>((res) => (finish = res)));
      render(<AccountConflictDialog />);
      act(() => showAccountConflict(conflict));

      await act(async () => {
        mocks.backHandlers.at(-1)?.();
        mocks.backHandlers.at(-1)?.();
      });
      expect(mocks.cancelKakaoPendingSignup).toHaveBeenCalledTimes(1);

      await act(async () => finish());
      await settle();
      expect(mocks.navigate).toHaveBeenCalledTimes(1);
    });

    it("앱 백버튼은 계정을 만들지 않는 쪽(원래 방법)으로 정리한다", async () => {
      mocks.cancelKakaoPendingSignup.mockResolvedValue(undefined);
      render(<AccountConflictDialog />);
      act(() => showAccountConflict(conflict));

      await act(async () => {
        mocks.backHandlers.at(-1)?.();
      });
      await settle();

      expect(mocks.cancelKakaoPendingSignup).toHaveBeenCalledWith("pending-token");
      expect(mocks.completeKakaoNewAccount).not.toHaveBeenCalled();
    });
  });
});
