import type { Translations } from "@/lib/i18n/translations";
import type { NsmSession, NsmVolumeBand } from "@/lib/nsm";
import { formatPace, type DistanceUnit } from "@/lib/units";

export const DISTANCES = [
  { label: "3K", m: 3000 },
  { label: "5K", m: 5000 },
  { label: "10K", m: 10000 },
  { label: "Half", m: 21097 },
  { label: "Full", m: 42195 },
];

export const PB_LABEL: Record<string, string> = {
  "3k": "3K", "5k": "5K", "10k": "10K", half: "Half", marathon: "Full",
};

export function parseTime(v: string): number | null {
  const input = v.trim();
  const hoursMatch = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(input);
  const minutesMatch = /^(\d{1,3}):?(\d{2})$/.exec(input);
  if (hoursMatch) {
    const [, hour, min, sec] = hoursMatch.map(Number);
    if (min >= 60 || sec >= 60 || hour * 60 + min > 420) return null;
    return hour * 3600 + min * 60 + sec;
  }
  if (!minutesMatch) return null;
  const [, min, sec] = minutesMatch.map(Number);
  if (min > 420 || sec >= 60) return null;
  return min * 60 + sec;
}

/** 1시간 이상은 h:mm:ss(하프 1:49:42), 1시간 미만은 m:ss. */
export function formatRecordTime(sec: number): string {
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h === 0 ? `${m}:${s}` : `${h}:${String(m).padStart(2, "0")}:${s}`;
}

export function isRetestDue(lastAssessmentAt?: string): boolean {
  return lastAssessmentAt != null
    && Date.now() - Date.parse(lastAssessmentAt) >= 28 * 86_400_000;
}

export function volumeBandLabel(band: NsmVolumeBand, t: Translations): string {
  switch (band) {
    case 0: return t.nsm_volume_band_0;
    case 1: return t.nsm_volume_band_1;
    case 2: return t.nsm_volume_band_2;
    case 3: return t.nsm_volume_band_3;
    case 4: return t.nsm_volume_band_4;
  }
}

export function sessionLabel(
  session: NsmSession,
  t: Translations,
  locale: string,
  unit: DistanceUnit,
): { title: string; sub: string } {
  if (session.kind === "EASY") return { title: t.nsm_easy_title, sub: t.nsm_easy_sub };
  if (session.kind === "LONGRUN") return { title: t.nsm_longrun_title, sub: t.nsm_longrun_sub };
  const name = session.kind === "SHORT"
    ? t.nsm_interval_short
    : session.kind === "MEDIUM" ? t.nsm_interval_medium : t.nsm_interval_long;
  const title = session.reps != null && session.repAmount != null && session.repUnit
    ? `${name} · ${session.reps} × ${t.nsm_rep_amount(session.repAmount, session.repUnit, locale)}`
    : name;
  const sub = session.targetPaceSec
    ? t.nsm_plan_session_sub(`${formatPace(1000, session.targetPaceSec, unit)}/${unit}`, session.restSec ?? 0)
    : "";
  return { title, sub };
}
