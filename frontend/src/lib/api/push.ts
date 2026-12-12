import type { User } from "firebase/auth";
import { apiFetch } from "./client";
import {
  forgetRegisteredPushToken,
  rememberRegisteredPushToken,
  type RegisteredPushToken,
} from "@/lib/pushPermission";

const PUSH_WRITE_TIMEOUT_MS = 10_000;

function withPushWriteTimeout<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_WRITE_TIMEOUT_MS);
  return send(controller.signal).finally(() => clearTimeout(timer));
}

export async function registerDeviceToken(user: User, fcmToken: string, platform: string): Promise<void> {
  await withPushWriteTimeout((signal) => apiFetch<void>("/api/me/device-tokens", {
    method: "POST",
    user,
    body: { fcmToken, platform },
    redirectOn401: false,
    signal,
  }));
  rememberRegisteredPushToken(fcmToken, platform, user.uid);
}

/**
 * 로그아웃 직전, 이 기기 토큰의 서버 등록을 해제한다(로그아웃한 계정의 알림이 이 기기로 오지 않게).
 * 실패는 호출부가 삼킨다. 서버는 호출자 본인 행만 지우고, 없는 토큰이어도 204.
 */
export async function unregisterDeviceToken(
  user: User,
  registered: RegisteredPushToken,
  signal?: AbortSignal,
): Promise<void> {
  await apiFetch<void>("/api/me/device-tokens", {
    method: "DELETE",
    user,
    body: { fcmToken: registered.token, platform: registered.platform },
    redirectOn401: false,
    signal,
  });
  forgetRegisteredPushToken(registered);
}

export function fetchNotificationSetting(
  user: User,
): Promise<{ enabled: boolean; hasToken: boolean }> {
  return apiFetch("/api/me/notification-setting", { user });
}

export function setNotificationSetting(user: User, enabled: boolean, redirectOn401 = true): Promise<void> {
  return withPushWriteTimeout((signal) => apiFetch<void>("/api/me/notification-setting", {
    method: "PUT",
    user,
    body: { enabled },
    redirectOn401,
    signal,
  }));
}
