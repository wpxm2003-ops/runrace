import type { ChallengeMember, PacerInfo } from "@/lib/api/types";
import { formatPace, type DistanceUnit } from "@/lib/units";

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
