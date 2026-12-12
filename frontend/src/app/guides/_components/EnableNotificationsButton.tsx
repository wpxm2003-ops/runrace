"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { Button } from "@/app/_components/ui/Button";
import {
  NotificationSettingsCta,
  useNotificationSettingsOpener,
} from "@/app/_components/NotificationSettingsCta";
import { redirectToLogin } from "@/lib/auth";
import { useNotificationSetting } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { useAuthUser } from "@/lib/useAuthUser";
import { currentRegisteredPushToken, onPushTokenRegistered, requestPushTokenSync } from "@/lib/pushPermission";
import {
  requestPushNotifications,
  type PushPermissionOutcome,
} from "@/lib/requestPushNotifications";
import { useNotificationPermission } from "@/lib/useNotificationPermission";

/** 가이드 등에서 쓰는 알림 허용 버튼. */
export function EnableNotificationsButton() {
  const { t } = useLocale();
  const { user } = useAuthUser();
  const uid = user?.uid;
  const [result, setResult] = useState<{ uid: string; outcome: PushPermissionOutcome }>();
  const [loadingUid, setLoadingUid] = useState<string>();
  const settingsOpenedRef = useRef(false);
  const settingsOpener = useNotificationSettingsOpener("guide", () => {
    settingsOpenedRef.current = true;
  });
  const { permission, setPermission } = useNotificationPermission();
  const { data, mutate } = useNotificationSetting(Capacitor.isNativePlatform() ? user : null);
  const registeredHere = useSyncExternalStore(
    onPushTokenRegistered,
    () => Boolean(uid && currentRegisteredPushToken(uid)?.uid === uid),
    () => false,
  );
  const status = uid && result?.uid === uid ? result.outcome : null;
  const loading = Boolean(uid && loadingUid === uid);
  const enableFailed = status === "token_failed" || status === "network_failed";
  const enabled = permission === "granted" && !enableFailed
    && (status === "granted" || (registeredHere && data?.enabled));

  useEffect(() => {
    if (uid && Capacitor.isNativePlatform()) return onPushTokenRegistered(() => void mutate());
  }, [uid, mutate]);

  useEffect(() => {
    if (!uid || !settingsOpenedRef.current || permission !== "granted") return;
    settingsOpenedRef.current = false;
    void requestPushTokenSync(uid, "granted", true).then((outcome) => {
      setResult({ uid, outcome: outcome === "registered" ? "granted" : outcome });
    });
  }, [permission, uid]);

  async function onEnable() {
    if (!uid) {
      redirectToLogin(typeof window !== "undefined" ? window.location.pathname : undefined);
      return;
    }
    if (loading) return;
    setLoadingUid(uid);
    try {
      const next = await requestPushNotifications(uid);
      if (next.outcome === "inactive") return;
      if (next.permission) setPermission(next.permission);
      setResult({ uid, outcome: next.outcome });
    } finally {
      setLoadingUid((current) => current === uid ? undefined : current);
    }
  }

  const statusMessage =
    status === "unsupported"
      ? t.guide_noti_unsupported
      : status === "token_failed"
        ? t.push_token_sync_failed
        : status === "network_failed"
          ? t.push_server_sync_failed
          : null;
  const showOsSettings = permission === "denied" || permission === "unknown"
    || (permission === "prompt" && status === "denied");

  return (
    <>
      <Button
        className="w-full px-4 py-3 text-sm font-medium"
        onClick={onEnable}
        disabled={loading || enabled}
      >
        {loading
          ? t.guide_noti_enabling
          : enabled
            ? t.guide_noti_granted
            : t.guide_noti_enable_btn}
      </Button>
      {statusMessage ? <p role="status" className="mt-2 text-xs text-zinc-600">{statusMessage}</p> : null}
      {showOsSettings ? (
        <>
          <p className="mt-2 text-xs text-zinc-600">
            {permission === "unknown" ? t.push_settings_unknown_desc : t.push_settings_denied_desc}
          </p>
          <NotificationSettingsCta opener={settingsOpener} className="mt-2" />
        </>
      ) : null}
    </>
  );
}
