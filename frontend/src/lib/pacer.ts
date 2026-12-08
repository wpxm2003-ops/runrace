import type { ChallengeMember, PacerInfo } from "@/lib/api/types";
import { KM_PER_MI, formatPace, type DistanceUnit } from "@/lib/units";

/**
 * 페이서 봇 — 레이스에 붙는 가상 참가자 1명. 서버가 진행 거리를 계산해 상세의 `pacer`로 내려준다
 * (backend challenge/domain/Pacer.java). 사람 참가자 목록·인원·순위에는 들어 있지 않다.
 */

/** 레이스를 만들 때 고를 수 있는 페이스(초/km): 5:30, 6:30, 7:30. 백엔드 Pacer.PACE_OPTIONS와 같다. */
export const PACER_PACE_OPTIONS = [330, 390, 450] as const;
/** 새 레이스 폼의 기본 페이서 — 가장 느린 7:30/km. 0이면 페이서 없음. */
export const DEFAULT_PACER_PACE_SEC = 450;
export const NO_PACER = 0;

/** 페이스 표기 — 사용자 단위 기준("7'30"/km", 마일이면 "/mi"로 환산). */
export function formatPacerPace(paceSecPerKm: number, unit: DistanceUnit): string {
  return `${formatPace(1000, paceSecPerKm, unit)}/${unit}`;
}

/** 페이서가 하루에 달리는 시간(초). 백엔드 Pacer.DAILY_RUN_SEC와 같다. */
export const PACER_DAILY_RUN_SEC = 30 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 페이스별 강도 — 선택지에 "느긋하게/보통/빠르게"로 붙인다. 목록 밖 페이스는 null. */
export type PacerLevel = "easy" | "normal" | "fast";
export function pacerLevel(paceSecPerKm: number): PacerLevel | null {
  if (paceSecPerKm === 450) return "easy";
  if (paceSecPerKm === 390) return "normal";
  if (paceSecPerKm === 330) return "fast";
  return null;
}

/** 하루치 거리(km) = 하루 달리는 시간 ÷ 페이스. 7:30 → 4, 6:30 → 약 4.615, 5:30 → 약 5.455. */
export function pacerDailyKm(paceSecPerKm: number, dailyRunSec: number = PACER_DAILY_RUN_SEC): number {
  return dailyRunSec / paceSecPerKm;
}

/** 페이서 거리 표기 — 사용자 단위, 소수 첫째 자리(끝자리 0 제거). 예: "4km", "4.6km", "2.5mi". */
export function formatPacerKm(km: number, unit: DistanceUnit): string {
  const v = unit === "mi" ? km / KM_PER_MI : km;
  return `${Number(v.toFixed(1))}${unit}`;
}

/**
 * 순위표 진행 거리 표기 — 소수 첫째 자리 고정, 내림(완주 전 29.97이 "30.0"으로 보이지 않게).
 * 예: "12.0km".
 */
export function formatPacerProgressKm(km: string | number, unit: DistanceUnit): string {
  const n = Number(km);
  if (!Number.isFinite(n)) return `${km}${unit}`;
  const v = unit === "mi" ? n / KM_PER_MI : n;
  return `${(Math.floor(v * 10 + 1e-9) / 10).toFixed(1)}${unit}`;
}

/**
 * 시각 atMs까지 쌓인 거리(km, 목표 상한 미적용). 백엔드 Pacer.kmAt과 같은 규칙 — 시작부터
 * 24시간 칸마다 하루치를 그 칸 안에 고르게 쌓고, 마지막 칸이 짧으면 그 안에 하루치를 다 채운다.
 * endMs가 null이면 끝없는 레이스.
 */
export function pacerKmAt(
  startMs: number,
  endMs: number | null,
  paceSecPerKm: number,
  atMs: number,
): number {
  const windowMs = endMs == null ? Number.POSITIVE_INFINITY : endMs - startMs;
  const t = Math.min(atMs - startMs, windowMs);
  if (t <= 0) return 0;
  const fullSlots = Math.floor(t / DAY_MS);
  const intoSlot = t - fullSlots * DAY_MS;
  let fraction = 0;
  if (intoSlot > 0) {
    const slotLen = Math.min(DAY_MS, windowMs - fullSlots * DAY_MS);
    fraction = intoSlot / slotLen;
  }
  return pacerDailyKm(paceSecPerKm) * (fullSlots + fraction);
}

/** 목표에 닿는 칸 번호(0부터). 기간 안에 못 채우면(또는 목표가 없으면) null. 백엔드 Pacer.finishAt과 같다. */
function finishSlotIndex(
  startMs: number,
  endMs: number | null,
  goalKm: number,
  paceSecPerKm: number,
): number | null {
  if (!(goalKm > 0)) return null;
  const slotsNeeded = goalKm / pacerDailyKm(paceSecPerKm);
  // 목표가 칸 경계에 딱 맞으면 다음 칸 시작이 아니라 그 칸 끝에서 완주한 것으로 본다.
  const slotIndex = Math.ceil(slotsNeeded) - 1;
  if (endMs != null && slotIndex * DAY_MS >= endMs - startMs) return null;
  return slotIndex;
}

/**
 * 목표에 닿는 시각(ms). 기간 안에 못 채우면 null. 백엔드 Pacer.finishAt과 같다.
 * 앱 코드에서는 쓰지 않는다 — 백엔드와의 규칙 일치를 테스트로 확인하는 용도로 둔다.
 */
export function pacerFinishAt(
  startMs: number,
  endMs: number | null,
  goalKm: number,
  paceSecPerKm: number,
): number | null {
  const slotIndex = finishSlotIndex(startMs, endMs, goalKm, paceSecPerKm);
  if (slotIndex == null) return null;
  const slotsNeeded = goalKm / pacerDailyKm(paceSecPerKm);
  const fraction = slotsNeeded - slotIndex;
  const slotStartMs = slotIndex * DAY_MS;
  const slotLen = endMs == null ? DAY_MS : Math.min(DAY_MS, endMs - startMs - slotStartMs);
  return startMs + slotStartMs + Math.ceil(fraction * slotLen);
}

/** 이 레이스 기준 페이서 예상 — 며칠째 완주하는지, 못 하면 끝날 때 몇 km인지. */
export type PacerForecast =
  | { kind: "finish"; day: number }
  | { kind: "short"; finalKm: number };

/**
 * 생성·수정 폼의 "이 레이스 기준" 미리보기. 기간·목표가 비었거나 말이 안 되면 null(숨김).
 * startAt·endAt은 Date가 읽을 수 있는 문자열(폼의 로컬 datetime 값 등).
 */
export function pacerForecast(
  startAt: string,
  endAt: string,
  goalKm: number,
  paceSecPerKm: number,
): PacerForecast | null {
  if (!(paceSecPerKm > 0) || !startAt || !endAt || !Number.isFinite(goalKm) || goalKm <= 0) {
    return null;
  }
  const startMs = Date.parse(startAt);
  const endMs = Date.parse(endAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const slotIndex = finishSlotIndex(startMs, endMs, goalKm, paceSecPerKm);
  if (slotIndex != null) return { kind: "finish", day: slotIndex + 1 };
  return { kind: "short", finalKm: Math.min(goalKm, pacerKmAt(startMs, endMs, paceSecPerKm, endMs)) };
}

export type BoardEntry =
  | { kind: "member"; member: ChallengeMember; index: number }
  | { kind: "pacer"; pacer: PacerInfo };

/**
 * 페이서가 사람 목록(서버가 순위 순으로 정렬해 내려준 그대로) 사이 어디에 끼는지.
 * 순위 규칙은 서버와 같다 — 완주자는 완주 시각 순, 미완주자는 거리 내림차순. 같으면 사람 먼저.
 * 시작 전에는 참여 순 목록이라 맨 뒤에 둔다.
 */
export function pacerInsertIndex(
  members: ChallengeMember[],
  pacer: PacerInfo,
  hasStarted: boolean,
): number {
  if (!hasStarted) return members.length;
  const pacerKm = Number(pacer.totalKm);
  const pacerFinish = pacer.finished && pacer.finishedAt ? Date.parse(pacer.finishedAt) : null;
  const idx = members.findIndex((m) => {
    const memberFinish = m.finished && m.finishedAt ? Date.parse(m.finishedAt) : null;
    if (pacerFinish != null) {
      return memberFinish == null || pacerFinish < memberFinish;
    }
    return memberFinish == null && pacerKm > Number(m.totalKm);
  });
  return idx < 0 ? members.length : idx;
}

/**
 * 사람 목록에 페이서 한 줄을 끼운 표시용 목록. `index`는 사람끼리의 순번이라 페이서가 순위
 * 숫자를 밀어내지 않는다(봇은 순위 밖).
 */
export function boardEntries(
  members: ChallengeMember[],
  pacer: PacerInfo | null | undefined,
  hasStarted: boolean,
): BoardEntry[] {
  const entries: BoardEntry[] = members.map((member, index) => ({ kind: "member", member, index }));
  if (!pacer) return entries;
  entries.splice(pacerInsertIndex(members, pacer, hasStarted), 0, { kind: "pacer", pacer });
  return entries;
}

/**
 * 접힌 리더보드에 보일 줄. 사람은 앞에서 `visibleCount`명만 보이고, 페이서는 접혀도 늘 보인다
 * (상대가 봇 하나뿐인 레이스에서 상대가 사라지면 안 된다). 페이서 자리가 접힌 구간이면 보이는
 * 사람들 바로 뒤에 둔다 — 보이는 줄끼리의 앞뒤는 그대로다.
 */
export function visibleBoardEntries(entries: BoardEntry[], visibleCount: number): BoardEntry[] {
  const out = entries.filter((e) => e.kind === "member" && e.index < visibleCount);
  // 페이서 앞에 있는 줄은 전부 사람이라, 페이서 위치 = 앞선 사람 수.
  const pacerAt = entries.findIndex((e) => e.kind === "pacer");
  if (pacerAt < 0) return out;
  out.splice(Math.min(pacerAt, out.length), 0, entries[pacerAt]);
  return out;
}

export type PacerOutcome =
  | { result: "beat" }
  | { result: "tie" }
  /** 시간 차(초) 또는 거리 차(km) 중 하나. */
  | { result: "behind"; gapSec: number | null; gapKm: number | null };

/**
 * 끝난 레이스에서 나와 페이서 비교. 순위 규칙과 같다 — 둘 다 완주했으면 먼저 들어온 쪽,
 * 한쪽만 완주했으면 완주한 쪽, 둘 다 못 했으면 더 멀리 간 쪽.
 */
export function pacerOutcome(me: ChallengeMember, pacer: PacerInfo): PacerOutcome {
  const meFinish = me.finished && me.finishedAt ? Date.parse(me.finishedAt) : null;
  const pacerFinish = pacer.finished && pacer.finishedAt ? Date.parse(pacer.finishedAt) : null;

  if (meFinish != null && pacerFinish != null) {
    if (meFinish < pacerFinish) return { result: "beat" };
    if (meFinish === pacerFinish) return { result: "tie" };
    return { result: "behind", gapSec: Math.round((meFinish - pacerFinish) / 1000), gapKm: null };
  }
  if (meFinish != null) return { result: "beat" };

  const diffKm = Number(pacer.totalKm) - Number(me.totalKm);
  if (pacerFinish != null) return { result: "behind", gapSec: null, gapKm: Math.max(0, diffKm) };
  if (diffKm < 0) return { result: "beat" };
  if (diffKm === 0) return { result: "tie" };
  return { result: "behind", gapSec: null, gapKm: diffKm };
}
