"use client";

import { useEffect } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { Capacitor } from "@capacitor/core";
import { useAuth } from "@/lib/AuthProvider";
import { registerDeviceToken, setNotificationSetting } from "@/lib/api/push";
import { markNativePermissionsReady } from "@/lib/nativePermissions";
import { reportClientError } from "@/lib/api";
import { track } from "@/lib/analytics";
import { pushTypeForAnalytics } from "@/lib/pushAnalytics";
import { nativeNavigate } from "@/lib/nativeNav";
import {
  canRegisterPushToken,
  checkNotificationPermission,
  notifyPushTokenRegistered,
  pushSyncIsCurrent,
  queuePushWrite,
  setPushTokenSyncHandler,
  type PushTokenSyncResult,
} from "@/lib/pushPermission";
import { PushPermissionPrompt } from "./PushPermissionPrompt";

/** 백그라운드 복귀 직후 Play Services 미준비 시 Google Play 팝업이 뜨는 것을 줄이기 위한 대기 */
const COLD_START_TOKEN_DELAY_MS = 1500;
const RESUME_TOKEN_DELAY_MS = 2000;
const TOKEN_RETRY_DELAY_MS = 1500;
const TOKEN_MAX_ATTEMPTS = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 위치 권한 팝업이 닫힐 때까지 대기 (허용/거부 모두 다음 단계로 진행) */
function requestLocationPermission(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      () => resolve(),
      () => resolve(),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

export function FcmBootstrap() {
  const { user } = useAuth();

  // 네이티브: 첫 실행 때는 GPS 권한만 요청한다.
  // 알림 권한은 레이스 참가·생성, 첫 운동 저장처럼 알림이 의미 있는 순간에 사전 설명을 거쳐
  // 요청한다(PushPermissionPrompt). 설명 없이 바로 물으면 거부가 늘고, 거부는 되돌리기 어렵다.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    requestLocationPermission()
      .catch((e: unknown) => {
        void reportClientError({
          message: e instanceof Error ? e.message : String(e),
          stack: e instanceof Error ? e.stack : undefined,
          kind: "fcm_permission_failed",
        });
      })
      .finally(() => markNativePermissionsReady());
  }, []);

  // 로그인 후: FCM 토큰 등록 (콜드스타트·백그라운드 복귀 시 Play Services 준비 대기)
  useEffect(() => {
    if (!user || !Capacitor.isNativePlatform()) return;

    const account = user;
    let cancelled = false;
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    const listeners: PluginListenerHandle[] = [];
    let registeredToken: string | null = null;
    let latestToken: string | null = null;
    let tokenInFlight: Promise<PushTokenSyncResult> | null = null;
    let enableInFlight: Promise<PushTokenSyncResult> | null = null;
    let tokenListenerAdded = false;
    const isCurrent = () => !cancelled && pushSyncIsCurrent(account.uid);

    async function fetchFcmTokenWithRetry(): Promise<string | null> {
      const { FirebaseMessaging } = await import("@capacitor-firebase/messaging");
      let lastError: unknown;
      for (let attempt = 0; attempt < TOKEN_MAX_ATTEMPTS; attempt++) {
        if (attempt > 0) await sleep(TOKEN_RETRY_DELAY_MS);
        if (!isCurrent()) return null;
        try {
          const { token } = await FirebaseMessaging.getToken();
          if (token) return token;
        } catch (e) {
          lastError = e;
        }
      }
      if (lastError !== undefined) throw lastError;
      return null;
    }

    function ensureTokenListener() {
      if (tokenListenerAdded || !isCurrent()) return;
      tokenListenerAdded = true;
      void (async () => {
        const { FirebaseMessaging } = await import("@capacitor-firebase/messaging");
        if (!isCurrent()) return;
        const handle = await FirebaseMessaging.addListener("tokenReceived", ({ token }) => {
          if (!isCurrent() || !token) return;
          latestToken = token;
          void autoSync();
        });
        if (cancelled) void handle.remove();
        else listeners.push(handle);
      })().catch(() => { tokenListenerAdded = false; });
    }

    async function syncTokenNow(): Promise<PushTokenSyncResult> {
      if (!isCurrent()) return "inactive";
      if (!latestToken) {
        try {
          latestToken = await fetchFcmTokenWithRetry();
        } catch (e) {
          if (!isCurrent()) return "inactive";
          void reportClientError({
            message: e instanceof Error ? e.message : String(e),
            stack: e instanceof Error ? e.stack : undefined,
            kind: "fcm_play_services",
          });
        }
      }
      if (!isCurrent()) return "inactive";
      if (!latestToken) return "token_failed";
      // 등록 중 갱신 이벤트가 오면 마지막 토큰까지 동기화하고 호출자에게 완료를 알린다.
      while (isCurrent() && latestToken !== registeredToken) {
        const token: string = latestToken;
        try {
          await queuePushWrite(async () => {
            if (!isCurrent()) return;
            await registerDeviceToken(account, token, Capacitor.getPlatform());
            if (!isCurrent()) return;
            registeredToken = token;
            notifyPushTokenRegistered();
          });
        } catch {
          return isCurrent() ? "network_failed" : "inactive";
        }
      }
      if (!isCurrent()) return "inactive";
      ensureTokenListener();
      return "registered";
    }

    function syncToken(): Promise<PushTokenSyncResult> {
      tokenInFlight ??= syncTokenNow().finally(() => { tokenInFlight = null; });
      return tokenInFlight;
    }

    async function autoSync() {
      if (!isCurrent()) return;
      const permission = await checkNotificationPermission();
      if (!canRegisterPushToken(permission) || !isCurrent()) return;
      await syncToken();
    }

    const releaseSyncHandler = setPushTokenSyncHandler(account.uid, (enableNotifications) => {
      if (!enableNotifications) return syncToken();
      enableInFlight ??= (async (): Promise<PushTokenSyncResult> => {
        const result = await syncToken();
        if (result !== "registered") return result;
        try {
          return await queuePushWrite(async () => {
            if (!isCurrent()) return "inactive";
            await setNotificationSetting(account, true, false);
            if (!isCurrent()) return "inactive";
            notifyPushTokenRegistered();
            return "registered";
          });
        } catch {
          return isCurrent() ? "network_failed" : "inactive";
        }
      })().finally(() => { enableInFlight = null; });
      return enableInFlight;
    });

    const startTimer = setTimeout(() => void autoSync(), COLD_START_TOKEN_DELAY_MS);

    // 알림 탭 시 분석 이벤트 — 푸시 효과/복귀 측정
    void import("@capacitor-firebase/messaging").then(async ({ FirebaseMessaging }) => {
      if (cancelled) return;
      const handle = await FirebaseMessaging.addListener("notificationActionPerformed", (event) => {
        const data = event.notification?.data as Record<string, unknown> | undefined;
        const type = typeof data?.type === "string" ? data.type : "unknown";
        void track("push_opened", { type: pushTypeForAnalytics(type) });
        // 푸시에 link(앱 내 경로)가 있으면 해당 위치로 이동
        const link = typeof data?.link === "string" ? data.link : null;
        if (link && link.startsWith("/")) nativeNavigate(link);
      });
      if (cancelled) void handle.remove();
      else listeners.push(handle);
    });

    void import("@capacitor/app").then(async ({ App }) => {
      if (cancelled) return;
      const handle = await App.addListener("appStateChange", ({ isActive }) => {
        if (!isActive || cancelled) return;
        clearTimeout(resumeTimer);
        resumeTimer = setTimeout(() => {
          if (registeredToken === latestToken && registeredToken && tokenListenerAdded) return;
          void autoSync();
        }, RESUME_TOKEN_DELAY_MS);
      });
      if (cancelled) void handle.remove();
      else listeners.push(handle);
    });

    return () => {
      cancelled = true;
      releaseSyncHandler();
      clearTimeout(startTimer);
      clearTimeout(resumeTimer);
      for (const handle of listeners.splice(0)) void handle.remove();
    };
    // user 객체 식별자(uid)에만 의존해 재등록 — user 객체 자체는 동일 uid라도 매 렌더 바뀔 수 있어 제외.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  return user ? <PushPermissionPrompt key={user.uid} userUid={user.uid} /> : null;
}
