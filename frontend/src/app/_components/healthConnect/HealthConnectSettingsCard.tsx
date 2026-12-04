"use client";

import type { User } from "firebase/auth";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/app/_components/ConfirmProvider";
import { Button } from "@/app/_components/ui/Button";
import { Card } from "@/app/_components/ui/Card";
import { track } from "@/lib/analytics";
import {
  openHealthConnectInstall,
  openHealthConnectSettings,
  requestHealthConnectPermissions,
  revokeHealthConnectPermissions,
} from "@/lib/healthConnect";
import {
  BACKFILL_DAYS,
  bannerWindowStart,
  getLastSyncedAt,
  isHealthConnectLinked,
  setHealthConnectLinked,
} from "@/lib/healthConnectImport";
import { useLocale } from "@/lib/i18n";
import { HealthConnectImportSheet } from "./HealthConnectImportSheet";
import { SamsungHealthGuide } from "./SamsungHealthGuide";
import { useHealthConnectState } from "./useHealthConnectState";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 설정의 Health Connect 연결·해제(설계 5.2). Android 앱에서만 보이고 웹에서는 렌더하지 않는다.
 *
 * 상태별 안내: Health Connect 미설치(Android 13 이하) / 업데이트 필요 / 기기 미지원 /
 * 구버전 APK(플러그인 없음) / 권한 거부. 연결 직후에는 "최근 30일 불러오기"를 제안한다.
 */
export function HealthConnectSettingsCard({ user }: { user: User }) {
  const { t } = useLocale();
  const confirm = useConfirm();
  const hc = useHealthConnectState();
  const [linked, setLinked] = useState(() => isHealthConnectLinked(user.uid));
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [offerBackfill, setOfferBackfill] = useState(false);
  const [sheetStart, setSheetStart] = useState<Date | null>(null);

  if (hc.status === "web") return null;

  async function onConnect() {
    if (busy) return;
    setBusy(true);
    try {
      const granted = await requestHealthConnectPermissions();
      await hc.refresh();
      const ok = granted.exercise && granted.distance;
      void track("health_connect_connect", { granted: ok, calories: granted.calories });
      if (!ok) {
        setDenied(true);
        return;
      }
      setDenied(false);
      setHealthConnectLinked(user.uid, true);
      setLinked(true);
      setOfferBackfill(true);
    } finally {
      setBusy(false);
    }
  }

  async function onDisconnect() {
    const ok = await confirm({
      title: t.hc_disconnect_title,
      message: t.hc_disconnect_message,
      confirmLabel: t.hc_settings_disconnect,
      cancelLabel: t.cancel,
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await revokeHealthConnectPermissions();
      setHealthConnectLinked(user.uid, false);
      setLinked(false);
      setOfferBackfill(false);
      await hc.refresh();
      void track("health_connect_disconnect");
      toast.success(t.hc_disconnected);
    } finally {
      setBusy(false);
    }
  }

  function openBackfill() {
    setOfferBackfill(false);
    setSheetStart(new Date(Date.now() - BACKFILL_DAYS * DAY_MS));
  }

  function openNew() {
    setSheetStart(bannerWindowStart(getLastSyncedAt(user.uid), new Date()));
  }

  const connected = linked && hc.canRead;
  // 앱 안에서는 연결했는데 Health Connect 쪽에서 권한을 꺼 버린 경우도 거부로 안내한다.
  const showDenied = denied || (linked && hc.status === "available" && hc.permissions != null && !hc.canRead);

  let body: ReactNode;
  if (hc.status == null) {
    body = <div className="mt-3 h-11 animate-pulse rounded-control bg-zinc-100" />;
  } else if (hc.status === "plugin_missing") {
    body = <p className="mt-2 text-sm text-zinc-600">{t.hc_status_plugin_missing}</p>;
  } else if (hc.status === "unsupported") {
    body = <p className="mt-2 text-sm text-zinc-600">{t.hc_status_unsupported}</p>;
  } else if (hc.status === "not_installed" || hc.status === "update_required") {
    body = (
      <>
        <p className="mt-2 text-sm text-zinc-600">
          {hc.status === "not_installed" ? t.hc_status_not_installed : t.hc_status_update_required}
        </p>
        <Button className="mt-3 w-full" variant="secondary" onClick={() => void openHealthConnectInstall()}>
          {hc.status === "not_installed" ? t.hc_status_install : t.hc_status_update}
        </Button>
      </>
    );
  } else if (connected) {
    body = (
      <>
        {offerBackfill ? (
          <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3">
            <p className="text-sm font-semibold text-sky-900">{t.hc_backfill_prompt_title}</p>
            <p className="mt-1 text-xs text-sky-800">{t.hc_backfill_prompt_body}</p>
            <div className="mt-2 flex gap-2">
              <Button className="flex-1" onClick={openBackfill}>
                {t.hc_backfill_now}
              </Button>
              <Button className="flex-1" variant="secondary" onClick={() => setOfferBackfill(false)}>
                {t.hc_later}
              </Button>
            </div>
          </div>
        ) : null}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={openNew} disabled={busy}>
            {t.hc_settings_check_new}
          </Button>
          <Button variant="secondary" onClick={openBackfill} disabled={busy}>
            {t.hc_settings_backfill}
          </Button>
        </div>
        <Button className="mt-2 w-full" variant="ghost" onClick={() => void onDisconnect()} disabled={busy}>
          {t.hc_settings_disconnect}
        </Button>
        <SamsungHealthGuide className="mt-3" />
      </>
    );
  } else {
    body = (
      <>
        <p className="mt-2 text-xs leading-relaxed text-zinc-500">{t.hc_connect_privacy}</p>
        {showDenied ? (
          <div className="mt-3 rounded-xl bg-amber-50 p-3">
            <p className="text-sm text-amber-900">{t.hc_permission_denied}</p>
            <Button
              className="mt-2 w-full"
              variant="secondary"
              onClick={() => void openHealthConnectSettings()}
            >
              {t.hc_permission_open_settings}
            </Button>
          </div>
        ) : null}
        <Button className="mt-3 w-full" onClick={() => void onConnect()} disabled={busy}>
          {t.hc_settings_connect}
        </Button>
        <SamsungHealthGuide className="mt-3" />
      </>
    );
  }

  return (
    <Card className="mt-4">
      <div id="health-connect" className="flex items-center justify-between gap-2">
        <div className="text-sm font-semibold text-zinc-900">⌚ {t.hc_settings_title}</div>
        {connected ? (
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
            {t.hc_settings_connected}
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-zinc-600">{t.hc_settings_desc}</p>
      {body}
      {sheetStart ? (
        <HealthConnectImportSheet user={user} start={sheetStart} onClose={() => setSheetStart(null)} />
      ) : null}
    </Card>
  );
}
