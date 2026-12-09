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
  it("인증이 그대로면 값을 그대로 넘긴다", async () => {
    const guard = authGuard(user);
    await expect(guard(Promise.resolve(42))).resolves.toBe(42);
  });

  it("기다리는 사이 로그아웃이 시작되고 값이 오면 StaleAuthError로 멈춘다", async () => {
    const guard = authGuard(user);
    const pending = guard(Promise.resolve("late"));
    beginLogout();
    await expect(pending).rejects.toBeInstanceOf(StaleAuthError);
  });

  it("기다리는 사이 로그아웃이 시작돼도 거부는 원래 오류 그대로 나온다", async () => {
    const original = new TypeError("network down");
    const guard = authGuard(user);
    const pending = guard(Promise.reject(original));
    beginLogout();
    await expect(pending).rejects.toBe(original);
  });

  it("만들 때 이미 로그아웃 중이면 바로 StaleAuthError를 던진다", () => {
    beginLogout();
    expect(() => authGuard(user)).toThrow(StaleAuthError);
  });
});
