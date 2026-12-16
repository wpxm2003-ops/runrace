"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { Capacitor } from "@capacitor/core";
import { useAuth } from "@/lib/AuthProvider";
import { initAnalytics, setAnalyticsUser, trackPageView } from "@/lib/analytics";
import { pingDailyActivity } from "@/lib/activityPing";
import { captureAcquisitionFromLocation, reportAcquisition } from "@/lib/acquisition";
import { captureRaceInviteFromLocation, reportRaceInvite } from "@/lib/raceInvite";
import { detectClientPlatform } from "@/lib/clientPlatform";
import { detectInternalTraffic } from "@/lib/internalTraffic";
import { isNsmReportPath } from "@/lib/nsmReportRoute";
import { refreshFirstUse } from "@/lib/firstUsePreferences";

/**
 * 재방문 측정 부팅 — AppShell에 한 번 마운트한다.
 *
 * 1. 앱 부팅 때 GA4를 초기화한다 → 이벤트 없이 나간 방문도 page_view·session_start가 남고,
 *    사용자 속성 platform(android_app | web | ios_web)이 붙는다.
 * 2. 로그인 상태가 정해지면(자동 로그인 복원 포함) GA4 사용자 ID를 맞춘다. 로그아웃이면 해제.
 * 3. 로그인 사용자의 일일 활성 핑 — 부팅 + 포그라운드 복귀(앱 appStateChange, 웹
 *    visibilitychange) 때 부르고, 실제 전송은 기기 현지 날짜로 하루 한 번(activityPing).
 * 4. 가입 경로 — 부팅 때 첫 방문 주소의 UTM·바깥 referrer 도메인을 보관하고, 로그인하면 계정당
 *    한 번 서버에 보고한다(acquisition). 서버는 가입 24시간 안의 계정에만 저장한다.
 * 5. 대결 초대 — 들어온 주소(로그인 화면이면 돌아갈 경로)에 초대 표시(?inv=)가 있으면 보관하고,
 *    로그인하면 한 번 보고한다(raceInvite). 가입 경로도 source=invite로 남긴다.
 * 6. 화면을 옮길 때마다 정제한 주소(운동 기록 ID·내부 경로 쿼리·프래그먼트 제거)로 page_view를
 *    직접 보낸다. GA4 자동 page_view는 초기화 config에서 끈다(send_page_view: false).
 * 7. 운영자 계정으로 로그인하면 이 기기를 GA4 내부 트래픽(traffic_type=internal)으로 표시한다
 *    (internalTraffic). 기기에 남아 로그아웃 뒤 방문도 내부로 빠진다.
 */
export function AnalyticsBootstrap() {
  const { user, loading } = useAuth();
  /** 마지막으로 GA4에 넘긴 사용자 ID. 같은 값이면 다시 보내지 않는다. */
  const appliedUidRef = useRef<string | null>(null);
  const initializedRef = useRef(false);
  const pathname = usePathname();

  useEffect(() => {
    if (initializedRef.current || isNsmReportPath(pathname)) return;
    initializedRef.current = true;
    // 화면 이동·로그인 리다이렉트로 주소가 바뀌기 전에, 들어온 주소 그대로 먼저 보관한다.
    captureAcquisitionFromLocation();
    // 초대 링크면 가입 경로를 초대로 덮는다(위 보관 뒤에 불러야 직접 유입 값을 바꾼다).
    captureRaceInviteFromLocation();
    void initAnalytics();
  }, [pathname]);

  useEffect(() => {
    if (isNsmReportPath(pathname)) return;
    void trackPageView(window.location.href, document.referrer);
  }, [pathname]);

  useEffect(() => {
    if (!user || isNsmReportPath(pathname)) return;
    void reportAcquisition(user);
    void reportRaceInvite(user);
    // The profile shortcut supplies this page's server result to analytics.
    if (pathname !== "/my" && pathname !== "/my.html") void detectInternalTraffic(user);
  }, [user, pathname]);

  useEffect(() => {
    if (loading || isNsmReportPath(pathname)) return;
    const uid = user?.uid ?? null;
    if (appliedUidRef.current === uid) return;
    appliedUidRef.current = uid;
    void setAnalyticsUser(uid);
  }, [user, loading, pathname]);

  useEffect(() => {
    if (!user) return;
    const platform = detectClientPlatform();
    const ping = () => {
      void pingDailyActivity(user, platform);
      refreshFirstUse();
    };
    ping();

    const onVisibility = () => {
      if (document.visibilityState === "visible") ping();
    };
    document.addEventListener("visibilitychange", onVisibility);

    // WebView가 visibilitychange를 놓치는 기기를 위해 네이티브 복귀 이벤트도 함께 듣는다.
    // 두 번 불려도 activityPing이 같은 날 한 번으로 거른다.
    let cancelled = false;
    let appListener: PluginListenerHandle | undefined;
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/app").then(async ({ App }) => {
        const handle = await App.addListener("appStateChange", ({ isActive }) => {
          if (isActive) ping();
        });
        if (cancelled) void handle.remove();
        else appListener = handle;
      });
    }

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void appListener?.remove();
    };
  }, [user]);

  return null;
}
