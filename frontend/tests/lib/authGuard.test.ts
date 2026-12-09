import type { User } from "firebase/auth";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ redirectToLogin: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

import { beginLogout, endLogout } from "@/lib/accessToken";
import { StaleAuthError } from "@/lib/api/apiError";
import { authGuard } from "@/lib/api/client";

const user = { uid: "user-a" } as unknown as User;

afterEach(() => {
  endLogout();
});

describe("authGuard", () => {
  it("인증이 그대로면 다시 확인해도 통과한다", () => {
    const checkAuth = authGuard(user);
    expect(() => checkAuth()).not.toThrow();
  });

  it("만든 뒤 로그아웃이 시작되면 다시 확인할 때 StaleAuthError를 던진다", () => {
    const checkAuth = authGuard(user);
    beginLogout();
    expect(() => checkAuth()).toThrow(StaleAuthError);
  });

  it("만들 때 이미 로그아웃 중이면 바로 StaleAuthError를 던진다", () => {
    beginLogout();
    expect(() => authGuard(user)).toThrow(StaleAuthError);
  });
});
