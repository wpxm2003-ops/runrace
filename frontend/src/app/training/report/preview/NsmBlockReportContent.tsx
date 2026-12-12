"use client";

import { useRef, useState } from "react";
import type { User } from "firebase/auth";
import { toast } from "sonner";
import { issueNsmReportShare, mapErrorMessage, revokeNsmReportShare, useNsmBlockReport } from "@/lib/api";
import { nsmReportShareUrl } from "@/lib/nsmReportRoute";
import { getAppUrl } from "@/lib/appUrl";
import { isNativeApp } from "@/lib/nativeNav";
import { formatHms } from "@/lib/paceMath";
import { formatDistance, formatPaceSecPerUnit, KM_PER_MI } from "@/lib/units";
import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import { captureAndSaveCard } from "@/lib/storyCard";
import Link from "next/link";
import ShareSummary from "../ShareSummary";

const COLOR = {
  gray: "#7E828B",
  green: "#FF5A16",
  amber: "#FBBF24",
  divider: "#1F2127",
  footer: "#5C606A",
};
const FONT =
  'ui-sans-serif, system-ui, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

export default function NsmBlockReportContent({ id, user }: { id: number; user: User }) {
  const { t } = useLocale();
  const { unit } = useUnit();
  const cardRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [link, setLink] = useState("");
  const { data, error, mutate } = useNsmBlockReport(id, user);

  if (error) {
    const message = mapErrorMessage(
      error,
      [{ codes: ["no_previous_retest"], message: t.nsm_block_no_previous }],
      () => t.nsm_block_not_found,
    );
    return (
      <div className="flex min-h-[50vh] items-center justify-center bg-zinc-50 px-6 text-center">
        <p className="text-sm text-zinc-500">{message}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center bg-zinc-50">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand border-t-transparent" />
      </div>
    );
  }

  const summary = {
    paceChangeSec: data.endThresholdPaceSec - data.startThresholdPaceSec,
    vdotChangeTenths: Math.round((data.endVdot - data.startVdot) * 10),
  };
  const factor = unit === "mi" ? KM_PER_MI : 1;
  const paceDiff = Math.sign(summary.paceChangeSec) * Math.round(Math.abs(summary.paceChangeSec) * factor);
  const vdotDiff = summary.vdotChangeTenths / 10;
  const paceUnit = unit === "mi" ? t.nsm_unit_sec_per_mi : t.nsm_unit_sec_per_km;
  const startPace = `${formatPaceSecPerUnit(data.startThresholdPaceSec * factor)}/${unit}`;
  const endPace = `${formatPaceSecPerUnit(data.endThresholdPaceSec * factor)}/${unit}`;

  async function changeShare(revoke: boolean) {
    if (shareBusy) return;
    setShareBusy(true);
    setLink("");
    try {
      if (revoke) {
        await revokeNsmReportShare(id, user);
      } else {
        const { token } = await issueNsmReportShare(id, user, summary);
        const origin = isNativeApp() && window.location.hostname === "localhost"
          ? new URL(getAppUrl()).origin : window.location.origin;
        setLink(nsmReportShareUrl(origin, token));
      }
      await mutate((current) => current && { ...current, shared: !revoke }, { revalidate: false });
    } catch {
      toast.error(t.nsm_share_error);
      await mutate().catch(() => undefined);
    } finally {
      setShareBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t.nsm_share_copied);
    } catch {
      toast.error(t.nsm_share_error);
    }
  }

  async function onSaveImage() {
    const node = cardRef.current;
    if (!node || busy) return;
    setBusy(true);
    try {
      await captureAndSaveCard(node, "runrace-nsm-report");
    } catch (e) {
      if ((e as { name?: string })?.name !== "AbortError") {
        toast.error(t.nsm_block_save_error);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bg-zinc-50">
      <article className="mx-auto w-full max-w-sm space-y-3 px-4 py-6">
        <h1 className="text-lg font-bold text-zinc-900">{t.nsm_block_title}</h1>
        <p className="text-xs text-zinc-500">{t.nsm_block_period(data.days)}</p>

        <div
          className="rounded-3xl p-5 shadow-sm"
          style={{ background: "linear-gradient(180deg, #0B0C10 0%, #17191F 100%)" }}
        >
          <div className="text-xs" style={{ color: COLOR.gray }}>
            {t.nsm_block_threshold_label}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[clamp(1.375rem,7vw,1.875rem)] leading-tight">
            <span className="whitespace-nowrap font-semibold text-white line-through opacity-50">
              {startPace}
            </span>
            <span className="font-semibold text-white">→</span>
            <span className="whitespace-nowrap font-bold" style={{ color: COLOR.green }}>
              {endPace}
            </span>
          </div>
          <div className="mt-1 text-sm font-medium" style={{ color: paceDiff <= 0 ? COLOR.green : COLOR.amber }}>
            {paceDiff <= 0 ? "▼" : "▲"} {Math.abs(paceDiff)}
            {paceUnit}
          </div>

          <div className="my-4 h-px" style={{ background: COLOR.divider }} />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-xs" style={{ color: COLOR.gray }}>
                {t.nsm_block_vdot_label}
              </div>
              <div className="mt-0.5 text-lg font-semibold text-white">
                {data.startVdot.toFixed(1)} → {data.endVdot.toFixed(1)}
                {/* 반올림 후 0이면 "(+0)"처럼 무의미한 델타는 표기하지 않는다(대시보드의 "–" 처리와 동일 취지) */}
                {vdotDiff !== 0 && (
                  <span className="ml-1 text-xs font-medium" style={{ color: vdotDiff > 0 ? COLOR.green : COLOR.amber }}>
                    ({vdotDiff > 0 ? "+" : ""}
                    {vdotDiff})
                  </span>
                )}
              </div>
            </div>
            <div>
              <div className="text-xs" style={{ color: COLOR.gray }}>
                {t.nsm_block_source_label}
              </div>
              <div className="mt-0.5 text-sm font-semibold text-white">
                {formatDistance(data.endSourceDistanceM, unit)} {formatHms(data.endSourceTimeSec)}
              </div>
            </div>
          </div>

          <div className="my-4 h-px" style={{ background: COLOR.divider }} />

          <div className="text-xs" style={{ color: COLOR.gray }}>
            {t.nsm_block_subt_label}
          </div>
          <div className="mt-0.5 text-lg font-semibold text-white">
            {t.nsm_report_unit_sessions(data.subTCompleted)} · {t.nsm_report_unit_minutes(data.subTMinutes)}
          </div>
        </div>

        <section className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4">
          <h2 className="font-semibold">{t.nsm_share_summary}</h2>
          <p className="text-sm text-zinc-600">{t.nsm_share_scope}</p>
          <ShareSummary report={summary} />
          <p role="status" className="text-sm">{data.shared ? t.nsm_share_active : t.nsm_share_private}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={shareBusy} onClick={() => void changeShare(false)}
              className="rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {data.shared ? t.nsm_share_rotate : t.nsm_share_create}
            </button>
            {data.shared && (
              <button type="button" disabled={shareBusy} onClick={() => void changeShare(true)}
                className="rounded-xl border px-3 py-2 text-sm font-semibold disabled:opacity-50">
                {t.nsm_share_revoke}
              </button>
            )}
          </div>
          {data.shared && link && (
            <div className="flex gap-2">
              <input aria-label={t.nsm_share_link} readOnly value={link} onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 rounded-lg border px-2 text-sm" />
              <button type="button" onClick={() => void copyLink()} className="text-sm font-semibold">
                {t.nsm_share_copy}
              </button>
            </div>
          )}
        </section>

        <button
          type="button"
          onClick={() => void onSaveImage()}
          disabled={busy}
          className="block w-full rounded-2xl border border-zinc-200 bg-white py-3 text-center text-sm font-semibold text-zinc-700 shadow-sm disabled:opacity-50"
        >
          {busy ? t.nsm_block_save_busy : `📸 ${t.nsm_block_save_image}`}
        </button>

        <Link
          href="/training/report"
          className="block rounded-2xl border border-zinc-200 bg-white py-3 text-center text-sm font-semibold text-zinc-700"
        >
          {t.nsm_report_title}
        </Link>
      </article>

      {/* 캡처 전용 오프스크린 카드(1080×1920, 그래픽 스토리 카드와 동일 톤) */}
      <div aria-hidden="true" style={{ position: "fixed", left: "-99999px", top: 0, pointerEvents: "none" }}>
        <div
          ref={cardRef}
          style={{
            width: 1080,
            height: 1920,
            boxSizing: "border-box",
            padding: "140px 100px 90px",
            background: "linear-gradient(180deg, #0B0C10 0%, #17191F 100%)",
            color: "#FFFFFF",
            fontFamily: FONT,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div style={{ fontSize: 42, color: COLOR.gray, letterSpacing: 1 }}>{t.nsm_block_threshold_label}</div>
          <div style={{ marginTop: 16, display: "flex", alignItems: "baseline", gap: 18 }}>
            <span style={{ fontSize: 70, fontWeight: 600, opacity: 0.45, textDecoration: "line-through" }}>
              {startPace}
            </span>
            <span style={{ fontSize: 70, fontWeight: 600, opacity: 0.6 }}>→</span>
          </div>
          <div style={{ marginTop: 6, fontSize: 148, fontWeight: 800, lineHeight: 1, letterSpacing: -3, color: COLOR.green }}>
              {endPace}
          </div>
          <div
            style={{
              marginTop: 20,
              fontSize: 48,
              fontWeight: 700,
              color: paceDiff <= 0 ? COLOR.green : COLOR.amber,
            }}
          >
            {paceDiff <= 0 ? "▼" : "▲"} {Math.abs(paceDiff)}
            {paceUnit}
          </div>

          <div style={{ marginTop: 70, height: 1, background: COLOR.divider }} />

          <div style={{ marginTop: 64, display: "flex", gap: 90 }}>
            <div>
              <div style={{ fontSize: 34, color: COLOR.gray }}>{t.nsm_block_vdot_label}</div>
              <div style={{ marginTop: 10, fontSize: 56, fontWeight: 700 }}>
                {data.startVdot.toFixed(1)} → {data.endVdot.toFixed(1)}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 34, color: COLOR.gray }}>{t.nsm_block_source_label}</div>
              <div style={{ marginTop: 10, fontSize: 56, fontWeight: 700 }}>
                {formatDistance(data.endSourceDistanceM, unit)} {formatHms(data.endSourceTimeSec)}
              </div>
            </div>
          </div>

          <div style={{ marginTop: 64 }}>
            <div style={{ fontSize: 34, color: COLOR.gray }}>{t.nsm_block_subt_label}</div>
            <div style={{ marginTop: 10, fontSize: 56, fontWeight: 700 }}>
              {t.nsm_report_unit_sessions(data.subTCompleted)} · {t.nsm_report_unit_minutes(data.subTMinutes)}
            </div>
          </div>

          <div style={{ flex: 1 }} />

          <div style={{ fontSize: 44, color: COLOR.gray }}>{t.nsm_block_period(data.days)}</div>
          <div style={{ marginTop: 28, display: "flex", alignItems: "center", gap: 14 }}>
            <div style={{ width: 12, height: 12, borderRadius: "50%", background: COLOR.green }} />
            <div style={{ fontSize: 40, color: COLOR.footer }}>runrace.co.kr</div>
          </div>
        </div>
      </div>
    </div>
  );
}
