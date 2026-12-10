"use client";

import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Button } from "@/app/_components/ui/Button";
import {
  NotificationSettingsCta,
  useNotificationSettingsOpener,
} from "@/app/_components/NotificationSettingsCta";
import { redirectToLogin } from "@/lib/auth";
import { useLocale } from "@/lib/i18n";
import { useAuthUser } from "@/lib/useAuthUser";
import { checkNotificationPermission } from "@/lib/pushPermission";
import {
  requestPushNotifications,
  type PushPermissionOutcome,
} from "@/lib/requestPushNotifications";

/** 가이드 등에서 쓰는 알림 허용 버튼. */
export function EnableNotificationsButton() {
  const { t } = useLocale();
  const { user } = useAuthUser();
  const [status, setStatus] = useState<PushPermissionOutcome | "idle">("idle");
  const [loading, setLoading] = useState(false);
  const settingsOpener = useNotificationSettingsOpener("guide");

  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      void checkNotificationPermission()
        .then((permission) => {
          if (permission === "granted") setStatus("granted");
        })
        .catch(() => {
          // 확인 실패는 버튼을 기본 상태로 둔다 — 누르면 다시 확인한다.
        });
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      setStatus("granted");
    }
  }, []);

  async function onEnable() {
    if (!user) {
      redirectToLogin(typeof window !== "undefined" ? window.location.pathname : undefined);
      return;
    }
    setLoading(true);
    try {
      setStatus(await requestPushNotifications(user));
    } finally {
      setLoading(false);
    }
  }

  // 거부됐으면 재설치 안내 대신 휴대폰 설정으로 보낸다(아래 NotificationSettingsCta).
  const statusMessage =
    status === "unsupported"
      ? t.guide_noti_unsupported
      : status === "login_required"
        ? t.guide_noti_login
        : null;

  return (
    <>
      <Button
        className="w-full px-4 py-3 text-sm font-medium"
        onClick={onEnable}
        disabled={loading || status === "granted"}
      >
        {loading
          ? t.guide_noti_enabling
          : status === "granted"
            ? t.guide_noti_granted
            : t.guide_noti_enable_btn}
      </Button>
      {statusMessage ? <p className="mt-2 text-xs text-zinc-600">{statusMessage}</p> : null}
      {status === "denied" || status === "unknown" ? (
        <>
          <p className="mt-2 text-xs text-zinc-600">
            {status === "denied" ? t.push_settings_denied_desc : t.push_settings_unknown_desc}
          </p>
          <NotificationSettingsCta opener={settingsOpener} className="mt-2" />
        </>
      ) : null}
    </>
  );
}
