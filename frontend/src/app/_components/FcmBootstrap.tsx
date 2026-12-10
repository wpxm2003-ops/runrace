"use client";

import { useEffect, useRef } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { Capacitor } from "@capacitor/core";
import type { User } from "firebase/auth";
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
  setPushTokenSyncHandler,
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
  const registeredRef = useRef<string | null>(null);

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

    // 계정이 바뀌면 같은 기기 토큰이라도 새 계정으로 다시 등록해야 한다.
    registeredRef.current = null;
    let cancelled = false;
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    // 등록된 플러그인 리스너. 등록(비동기)이 정리보다 늦게 끝나면 그 자리에서 해제한다.
    const listeners: PluginListenerHandle[] = [];
    let tokenListenerAdded = false;

    async function fetchFcmTokenWithRetry(): Promise<string | null> {
      const { FirebaseMessaging } = await import("@capacitor-firebase/messaging");
      let lastError: unknown;
      for (let attempt = 0; attempt < TOKEN_MAX_ATTEMPTS; attempt++) {
        if (cancelled) return null;
        if (attempt > 0) await sleep(TOKEN_RETRY_DELAY_MS);
        try {
          const { token } = await FirebaseMessaging.getToken();
          if (token) return token;
        } catch (e) {
          lastError = e;
          console.warn("FCM getToken retry", attempt + 1, e);
        }
      }
      // 재시도 모두 실패 → 호출부(syncToken)에서 한 번에 기록하도록 throw
      if (lastError !== undefined) throw lastError;
      return null;
    }

    /** 토큰이 서버에 등록돼 있으면(이번에 등록했거나 이미 등록됨) true. */
    async function syncTokenNow(): Promise<boolean> {
      if (cancelled) return false;

      // FCM 토큰 취득 — Play Services 오류는 별도 집계
      let token: string | null = null;
      try {
        // 권한은 확인만 한다. 요청은 사전 설명 시트·설정 토글이 사용자 동작 직후에 한다.
        // 권한을 읽지 못하는 빌드(unknown)도 등록한다 — 휴대폰 설정에서 켠 사용자는 그래야 알림을 받는다.
        const permission = await checkNotificationPermission();
        if (cancelled || !canRegisterPushToken(permission)) return false;

        token = await fetchFcmTokenWithRetry();
        if (cancelled || !token) return false;
        if (token === registeredRef.current) return true;
      } catch (e) {
        if (cancelled) return false;
        // Play Services/FCM 초기화 실패 — 빈도·대상 유저 집계용으로 기록
        void reportClientError({
          message: e instanceof Error ? e.message : String(e),
          stack: e instanceof Error ? e.stack : undefined,
          kind: "fcm_play_services",
        });
        return false;
      }

      // 서버 토큰 등록 — 일시적 네트워크 오류는 다음 앱 복귀 시 자동 재시도됨
      try {
        await registerDeviceToken(user as User, token, Capacitor.getPlatform());
        registeredRef.current = token;
        notifyPushTokenRegistered();

        const { FirebaseMessaging } = await import("@capacitor-firebase/messaging");
        if (!tokenListenerAdded && !cancelled) {
          tokenListenerAdded = true;
          const handle = await FirebaseMessaging.addListener("tokenReceived", async ({ token: newToken }) => {
            if (!newToken || newToken === registeredRef.current) return;
            await registerDeviceToken(user as User, newToken, Capacitor.getPlatform());
            registeredRef.current = newToken;
          });
          // 등록이 끝나기 전에 정리됐으면 바로 해제한다(이전 계정으로 토큰이 등록되지 않게).
          if (cancelled) void handle.remove();
          else listeners.push(handle);
        }
        return true;
      } catch {
        // 네트워크 오류 등 일시적 실패 — registeredRef가 null로 남으므로 복귀 시 재시도됨
        return registeredRef.current === token;
      }
    }

    // 콜드스타트·복귀·권한 허용 직후 요청이 겹쳐도 등록은 한 번만 돈다.
    let inflight: Promise<boolean> | null = null;
    function syncToken(): Promise<boolean> {
      inflight ??= syncTokenNow().finally(() => {
        inflight = null;
      });
      return inflight;
    }

    void sleep(COLD_START_TOKEN_DELAY_MS).then(() => syncToken());

    // 사전 설명 시트·설정 토글에서 권한을 막 허용했을 때 — 진행 중인 동기화(허용 전 권한 확인일 수
    // 있음)가 끝나길 기다린 뒤 새로 확인한다.
    const releaseSyncHandler = setPushTokenSyncHandler(async (enableNotifications) => {
      if (inflight) await inflight;
      const registered = await syncToken();
      if (!registered || cancelled) return false;
      if (enableNotifications) {
        await setNotificationSetting(user, true);
        if (!cancelled) notifyPushTokenRegistered();
      }
      return !cancelled;
    });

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
          // 이미 토큰이 등록됐으면 복귀 시 재요청하지 않는다 — Play Services 팝업 유발 방지(완화 ②)
          // 휴대폰 설정에서 알림을 켜고 돌아온 경우는 여기서 토큰이 등록된다.
          if (registeredRef.current) return;
          void syncToken();
        }, RESUME_TOKEN_DELAY_MS);
      });
      if (cancelled) void handle.remove();
      else listeners.push(handle);
    });

    return () => {
      cancelled = true;
      releaseSyncHandler();
      clearTimeout(resumeTimer);
      for (const handle of listeners.splice(0)) void handle.remove();
    };
    // user 객체 식별자(uid)에만 의존해 재등록 — user 객체 자체는 동일 uid라도 매 렌더 바뀔 수 있어 제외.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  return <PushPermissionPrompt />;
}
