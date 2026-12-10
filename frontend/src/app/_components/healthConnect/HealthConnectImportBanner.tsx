"use client";

import type { User } from "firebase/auth";
import { useEffect, useState } from "react";
import {
  bannerWindowStart,
  getLastSyncedAt,
  isHealthConnectLinked,
  type ImportRow,
} from "@/lib/healthConnectImport";
import { getBannerRows } from "@/lib/healthConnectBannerCache";
import { useLocale } from "@/lib/i18n";
import { HealthConnectImportSheet } from "./HealthConnectImportSheet";
import { loadImportRows } from "./loadImportRows";
import { useHealthConnectState } from "./useHealthConnectState";

/**
 * 운동 화면 진입 시 "가져올 운동 N건" 배너(설계 5.2 A).
 * Android 앱에서 Health Connect를 연결해 둔 사용자에게만, 가져올 기록이 있을 때만 보인다.
 * 읽기·미리보기에 실패하면 조용히 숨는다(운동 시작을 방해하지 않는다).
 *
 * Health Connect에서 나온 값(후보 수·결과 수·권한 상태)은 분석 도구(GA4)로 보내지 않는다.
 * 개인정보처리방침·Play 건강 데이터 선언의 "분석 목적 아님"과 맞추기 위해서다(docs/analytics-events.md).
 */
export function HealthConnectImportBanner({ user }: { user: User }) {
  const { t } = useLocale();
  const hc = useHealthConnectState();
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [start, setStart] = useState<Date | null>(null);
  const [open, setOpen] = useState(false);
  const linked = isHealthConnectLinked(user.uid);
  const canRead = hc.canRead;

  useEffect(() => {
    if (!linked || !canRead) return;
    let cancelled = false;
    // 연결·권한을 확인한 뒤에만 캐시를 본다. 60초 안에 다시 들어오면 다시 읽지 않는다(메모리 전용).
    getBannerRows(user.uid, async () => {
      const from = bannerWindowStart(getLastSyncedAt(user.uid), new Date());
      return { start: from, rows: await loadImportRows(user, from) };
    })
      .then((loaded) => {
        if (cancelled) return;
        setStart(loaded.start);
        setRows(loaded.rows);
      })
      .catch(() => {
        if (!cancelled) setRows(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user, linked, canRead]);

  if (!linked || !canRead || !rows || rows.length === 0 || !start) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mb-3 flex w-full items-center gap-3 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-left"
      >
        <span className="text-lg" aria-hidden="true">
          ⌚
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-sky-900">{t.hc_banner(rows.length)}</span>
          <span className="block truncate text-xs text-sky-700">{t.hc_banner_sub}</span>
        </span>
        <span className="text-lg leading-none text-sky-300" aria-hidden="true">
          ›
        </span>
      </button>
      {open ? (
        <HealthConnectImportSheet
          user={user}
          start={start}
          initialRows={rows}
          onClose={() => setOpen(false)}
          onDone={() => setRows([])}
          onRowsChanged={setRows}
        />
      ) : null}
    </>
  );
}
