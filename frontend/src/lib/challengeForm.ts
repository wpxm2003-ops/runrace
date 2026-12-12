import {
  containsForbiddenText,
  stripForbiddenText,
} from "@/lib/forbiddenTextChars";
import { goalKmFromInput, goalMaxInUnit, type DistanceUnit } from "@/lib/units";
import { toDateTimeLocal } from "@/lib/format";

/** datetime-local 입력값 (yyyy-MM-ddTHH:mm) */
export function formatLocalDateTime(d: Date): string {
  return toDateTimeLocal(d);
}

/** datetime-local min: 현재 시각(초 단위 절삭) */
export function minStartAtLocal(): string {
  const d = new Date();
  d.setSeconds(0, 0);
  return formatLocalDateTime(d);
}

/** datetime-local 문자열에 일수를 더한다(음수 가능). 입력칸 min/max 계산용. */
export function plusDaysLocal(local: string, days: number): string {
  const d = new Date(local);
  d.setDate(d.getDate() + days);
  return formatLocalDateTime(d);
}

export function defaultEndAtAfterStart(startAtLocal: string): string {
  const d = new Date(startAtLocal);
  d.setHours(d.getHours() + 1);
  return formatLocalDateTime(d);
}

export type ChallengeFormValues = {
  title: string;
  goalKm: string;
  maxMembers: string;
  startAt: string;
  endAt: string;
  /** 내기(페널티/보상) 텍스트 — 선택값(빈 문자열 가능). */
  stake: string;
};

/** 레이스 제목 최대 길이 (UTF-8 바이트) */
export const TITLE_MAX_BYTES = 50;

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** UTF-8 바이트 기준으로 문자열을 잘라 낸다. */
export function truncateToUtf8Bytes(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  let used = 0;
  let out = "";
  for (const char of value) {
    const n = encoder.encode(char).length;
    if (used + n > maxBytes) break;
    used += n;
    out += char;
  }
  return out;
}
/** DB `challenge.max_members` 상한 (백엔드 validateRoomInput) */
export const MAX_MEMBERS = 50;
/** 목표 km 상한 */
export const MAX_GOAL_KM = 1000;

export function isTitleAllowed(title: string): boolean {
  const t = title.trim();
  return t.length > 0 && !containsForbiddenText(t);
}

export type SanitizeTitleResult = {
  value: string;
  removedSpecial: boolean;
  truncated: boolean;
};

/** 제목: 금지 문자 제거 + UTF-8 최대 바이트 */
export function sanitizeTitle(value: string): SanitizeTitleResult {
  const withoutSpecial = stripForbiddenText(value);
  const removedSpecial = withoutSpecial.length !== value.length;
  const valueOut = truncateToUtf8Bytes(withoutSpecial, TITLE_MAX_BYTES);
  const truncated = utf8ByteLength(valueOut) < utf8ByteLength(withoutSpecial);
  return { value: valueOut, removedSpecial, truncated };
}

/** 숫자 외 문자를 제거한다(목표 km 등 정수 입력용). */
export function sanitizeDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/** 내기 텍스트 최대 길이(문자) — 백엔드 STAKE_MAX_CHARS와 일치. */
export const STAKE_MAX_CHARS = 30;

/** 내기 텍스트: 금지 문자 제거 + 최대 길이 컷(선택값이라 빈 값 허용). */
export type SanitizeStakeResult = {
  value: string;
  removedSpecial: boolean;
  truncated: boolean;
};

export function sanitizeStake(value: string): SanitizeStakeResult {
  const withoutSpecial = stripForbiddenText(value);
  const removedSpecial = withoutSpecial.length !== value.length;
  const valueOut = withoutSpecial.slice(0, STAKE_MAX_CHARS);
  const truncated = valueOut.length < withoutSpecial.length;
  return { value: valueOut, removedSpecial, truncated };
}

export function isStakeAllowed(stake: string): boolean {
  const s = stake.trim();
  if (!s) return true;
  return !containsForbiddenText(s);
}

export type ClampNumericResult = {
  value: string;
  clamped: boolean;
};

/** 목표 거리: 숫자+소수점, 선택 단위 기준 상한(=GOAL_MAX_KM km) 클램프. */
export function clampGoalKm(value: string, unit: DistanceUnit): ClampNumericResult {
  let cleaned = value.replace(/[^0-9.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot !== -1) {
    // 소수점은 하나만 — 이후의 점은 제거
    cleaned = cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, "");
  }
  if (cleaned === "" || cleaned === ".") return { value: cleaned, clamped: false };
  const n = parseFloat(cleaned);
  const max = goalMaxInUnit(unit);
  if (Number.isFinite(n) && n > max) {
    return { value: String(max), clamped: true };
  }
  return { value: cleaned, clamped: false };
}

/** 경품 최대 등수 = min(정원, 10). 정원 입력이 비거나 잘못되면 10으로 폴백. */
export function prizeMaxRank(maxMembers: string): number {
  return Math.max(1, Math.min(parseInt(maxMembers || "0", 10) || 10, 10));
}

/** 인원수: 숫자만, 최대 {@link MAX_MEMBERS}명 */
export function clampMaxMembers(value: string): ClampNumericResult {
  const digits = sanitizeDigits(value);
  if (!digits) return { value: "", clamped: false };
  const n = parseInt(digits, 10);
  if (n > MAX_MEMBERS) {
    return { value: String(MAX_MEMBERS), clamped: true };
  }
  return { value: String(n), clamped: false };
}

export type ChallengeFormValidationMessages = {
  titleRequired: string;
  titleSpecial: string;
  titleMax: string;
  goalRequired: string;
  goalRange: string;
  membersRequired: string;
  membersRange: string;
  startRequired: string;
  endRequired: string;
  startTooSoon: string;
  endAfterStart: string;
  durationTooLong: string;
  stakeSpecial: string;
  stakeTooLong: string;
};

/** 레이스 최대 기간(일) — 백엔드 RaceRules.MAX_DURATION_DAYS와 일치. */
export const MAX_RACE_DURATION_DAYS = 31;
const MAX_RACE_DURATION_MS = MAX_RACE_DURATION_DAYS * 24 * 60 * 60 * 1000;

export type DateWindowMessages = {
  startRequired: string;
  endRequired: string;
  startTooSoon: string;
  endAfterStart: string;
  durationTooLong: string;
};

/** 폼을 작성하는 사이 과거가 된 시작 시각을 보정하는 유예 범위. */
export const START_AT_GRACE_MS = 5 * 60_000;

type FormResult<T> = { ok: true; payload: T } | { ok: false; error: string };

/**
 * 일반·크루 레이스에 전송할 날짜 범위. 같은 시각으로 보정하고 보정된 값으로 기간을 검증한다.
 */
export function prepareRaceWindow(
  startAt: string,
  endAt: string,
  msgs: DateWindowMessages,
  nowMs = Date.now(),
): FormResult<{ startAt: string; endAt: string }> {
  if (!startAt) return { ok: false, error: msgs.startRequired };
  if (!endAt) return { ok: false, error: msgs.endRequired };
  const startMs = new Date(startAt).getTime();
  const endMs = new Date(endAt).getTime();
  if (!Number.isFinite(startMs)) return { ok: false, error: msgs.startRequired };
  if (!Number.isFinite(endMs)) return { ok: false, error: msgs.endRequired };

  const nowMinute = Math.floor(nowMs / 60_000) * 60_000;
  if (nowMinute - startMs > START_AT_GRACE_MS) {
    return { ok: false, error: msgs.startTooSoon };
  }
  // 지난 시작 시각은 다음 분으로 넘겨 전송 중 분 경계가 지나도 서버에서 유효하게 한다.
  const effectiveStartMs = startMs <= nowMs ? nowMinute + 60_000 : startMs;
  if (endMs <= effectiveStartMs) {
    return { ok: false, error: msgs.endAfterStart };
  }
  if (endMs - effectiveStartMs > MAX_RACE_DURATION_MS) {
    return { ok: false, error: msgs.durationTooLong };
  }
  return {
    ok: true,
    payload: {
      startAt: new Date(effectiveStartMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
    },
  };
}

export type ValidateChallengeFormOptions = {
  /** 수정 시 현재 참여 인원(인원수 하한) */
  minMembers?: number;
  /** 목표 입력 단위(목표를 km로 환산해 범위 검증) */
  unit?: DistanceUnit;
};

export type ChallengeFormPayload = {
  title: string;
  goalKm: number;
  maxMembers: number;
  startAt: string;
  endAt: string;
  stake: string;
};

export function prepareChallengeForm(
  form: ChallengeFormValues,
  msgs: ChallengeFormValidationMessages,
  options?: ValidateChallengeFormOptions,
  nowMs = Date.now(),
): FormResult<ChallengeFormPayload> {
  const minMembers = options?.minMembers ?? 1;
  const title = form.title.trim();
  if (!title) return { ok: false, error: msgs.titleRequired };
  if (!isTitleAllowed(title)) return { ok: false, error: msgs.titleSpecial };
  if (utf8ByteLength(title) > TITLE_MAX_BYTES) return { ok: false, error: msgs.titleMax };

  if (!form.goalKm.trim()) return { ok: false, error: msgs.goalRequired };
  const goalKm = goalKmFromInput(form.goalKm, options?.unit ?? "km");
  if (!Number.isFinite(goalKm) || goalKm <= 0 || goalKm > MAX_GOAL_KM) {
    return { ok: false, error: msgs.goalRange };
  }

  if (!form.maxMembers.trim()) return { ok: false, error: msgs.membersRequired };
  const max = parseInt(form.maxMembers, 10);
  if (!Number.isFinite(max) || max < minMembers || max > MAX_MEMBERS) {
    return { ok: false, error: msgs.membersRange };
  }

  const window = prepareRaceWindow(form.startAt, form.endAt, msgs, nowMs);
  if (!window.ok) return window;

  const stake = form.stake.trim();
  if (!isStakeAllowed(stake)) return { ok: false, error: msgs.stakeSpecial };
  if (stake.length > STAKE_MAX_CHARS) return { ok: false, error: msgs.stakeTooLong };
  return {
    ok: true,
    payload: { title, goalKm, maxMembers: max, ...window.payload, stake },
  };
}
