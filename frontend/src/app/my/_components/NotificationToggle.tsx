"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { Card } from "@/app/_components/ui/Card";
import { Switch } from "@/app/_components/ui/Switch";
import { useAlert } from "@/app/_components/ConfirmProvider";
import {
  NotificationSettingsCta,
  useNotificationSettingsOpener,
} from "@/app/_components/NotificationSettingsCta";
import { useNotificationSetting, setNotificationSetting } from "@/lib/api";
import { track } from "@/lib/analytics";
import { isIosWeb, isNativeApp } from "@/lib/nativeNav";
import { useLocale } from "@/lib/i18n";
import {
  onPushTokenRegistered,
  permissionResultLabel,
  requestPushTokenSync,
} from "@/lib/pushPermission";
import { markPushPromptAnswered } from "@/lib/pushPrompt";
import { requestPushNotifications } from "@/lib/requestPushNotifications";
import { useNotificationPermission } from "@/lib/useNotificationPermission";
import { toast } from "sonner";

/**
 * 푸시 알림 수신 토글 — users.push_enabled를 갱신한다.
 * 이 기기 토큰이 아직 없거나 OS 알림 권한이 없으면 토글이 권한 요청을 대신한다:
 * OS가 물어볼 수 있으면 바로 권한 팝업을 띄우고, OS가 더 이상 묻지 않으면 휴대폰 설정으로 안내한다.
 */
export function NotificationToggle({ user }: { user: User }) {
  const { t } = useLocale();
  const alert = useAlert();
  const { data, isLoading, mutate } = useNotificationSetting(user);
  const { permission, setPermission } = useNotificationPermission();
  const [saving, setSaving] = useState(false);
  const settingsOpenedRef = useRef(false);
  const settingsOpener = useNotificationSettingsOpener("settings", () => {
    settingsOpenedRef.current = true;
  });
  // 디바이스 토큰이 없으면(앱 푸시 미동의) 항상 OFF로 보이게 한다.
  const hasToken = data?.hasToken ?? false;
  // OS 알림 권한이 없으면 서버에 토큰이 있어도 알림이 화면에 뜨지 않는다 — OFF로 보이고, 누르면 권한부터 받는다.
  // 권한을 읽지 못하던 빌드(unknown)에서 토큰을 등록한 사용자가 앱을 업데이트하면 이 상태가 된다.
  const osBlocksPush = permission === "prompt" || permission === "denied";
  const enabled = hasToken && !osBlocksPush ? (data?.enabled ?? false) : false;
  // OS가 더 이상 묻지 않는 상태 — 휴대폰 설정에서만 켤 수 있다.
  const blockedByOs = permission === "denied";
  // 권한을 읽지 못하는 앱 빌드 — 앱 안에서 켤 수 없으니 휴대폰 설정 버튼을 함께 둔다.
  const permissionUnknown = permission === "unknown";

  // 토큰이 등록되면(권한 허용 직후, 휴대폰 설정에서 켜고 복귀) 서버 상태를 다시 읽는다.
  useEffect(() => onPushTokenRegistered(() => void mutate()), [mutate]);

  // 휴대폰 설정에서 켜고 돌아왔다 — 결과를 남기고 토큰 등록을 바로 요청한다
  // (FcmBootstrap의 복귀 동기화와 겹쳐도 등록은 한 번만 돈다).
  useEffect(() => {
    if (!settingsOpenedRef.current || permission !== "granted") return;
    settingsOpenedRef.current = false;
    void track("push_permission_result", { result: "granted", source: "os_settings" });
    void requestPushTokenSync(user.uid, "granted", true).then((outcome) => {
      if (outcome === "token_failed") toast.error(t.push_token_sync_failed);
      if (outcome === "network_failed") toast.error(t.push_server_sync_failed);
    });
  }, [permission, t, user.uid]);

  async function enableWithoutToken() {
    // 웹은 앱 푸시가 없다 — iOS는 준비 중 안내, 그 외는 Android 앱 안내.
    if (!isNativeApp()) {
      void alert({
        title: t.my_notification_label,
        message: isIosWeb() ? t.push_ios_unavailable_message : t.push_app_only_message,
        confirmLabel: t.confirm,
      });
      return;
    }
    setSaving(true);
    try {
      const result = await requestPushNotifications(user.uid);
      if (result.permission === "denied" && !result.prompted) {
        setPermission("denied");
        await settingsOpener.open();
        return;
      }
      if (result.outcome === "inactive") return;
      if (result.permission) setPermission(result.permission);
      if (result.prompted && result.permission) {
        if (result.permission !== "unknown") markPushPromptAnswered();
        void track("push_permission_result", {
          result: permissionResultLabel(result.permission),
          source: "settings",
        });
      }
      if (result.outcome === "token_failed") {
        toast.error(t.push_token_sync_failed);
      } else if (result.outcome === "network_failed") {
        toast.error(t.push_server_sync_failed);
      } else if (result.outcome === "granted" || result.outcome === "unknown") {
        await mutate();
      }
    } catch {
      toast.error(t.error_occurred);
    } finally {
      setSaving(false);
    }
  }

  async function onToggle() {
    if (isLoading || saving) return;
    if (!enabled && (isNativeApp() || !hasToken)) {
      await enableWithoutToken();
      return;
    }
    const next = !enabled;
    setSaving(true);
    void mutate({ enabled: next, hasToken }, { revalidate: false }); // 낙관적 업데이트
    try {
      await setNotificationSetting(user, next);
      void track("push_toggle", { enabled: next });
    } catch {
      void mutate(); // 실패 시 서버 값으로 되돌림
      toast.error(t.error_occurred);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mt-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-zinc-900">{t.my_notification_label}</div>
          <p className="mt-0.5 text-xs text-zinc-500">{t.my_notification_desc}</p>
        </div>
        <Switch
          checked={enabled}
          label={t.my_notification_label}
          disabled={isLoading || saving}
          onToggle={() => void onToggle()}
        />
      </div>
      {blockedByOs || permissionUnknown ? (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-xs text-zinc-500">
            {blockedByOs ? t.push_settings_denied_desc : t.push_settings_unknown_desc}
          </p>
          <NotificationSettingsCta opener={settingsOpener} className="mt-2" />
        </div>
      ) : null}
    </Card>
  );
}
