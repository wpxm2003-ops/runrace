/** 화면 표시용 날짜/숫자 포맷 모음. 날짜 순서는 locale를 따르고 시간은 24h로 고정한다.
 *  (입력 폼용 날짜 계산은 challengeForm.ts / toDateTimeInputValue 참고) */

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 연·월(1-based) → 그 달의 일수. */
export function daysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

/** Advance a calendar date independently of the viewer's clock and daylight saving changes. */
export function nextDateKey(dateKey: string): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().split("T")[0];
}

/** 연·월(1-based)·일 → "YYYY-MM-DD". */
export function ymd(year: number, month1Based: number, day: number): string {
  return `${year}-${pad2(month1Based)}-${pad2(day)}`;
}

/** Date → datetime-local 값(yyyy-MM-ddTHH:mm), 로컬 타임존 기준. 입력 폼 날짜의 단일 출처. */
export function toDateTimeLocal(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * 요일 라벨 7개 (locale 기준). startMonday=true면 월요일 시작, 아니면 일요일 시작.
 * 매직 기준일을 한곳에 가둬 캘린더 헤더 표기를 통일한다.
 */
export function weekdayLabels(locale: string, startMonday = false): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: "short" });
  // 2023-01-01은 일요일. 월요일 시작이면 하루 밀어 2023-01-02(월)부터.
  const base = startMonday ? 2 : 1;
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2023, 0, base + i)));
}

/** 24h HH:mm */
function timeHm(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 24h HH:mm:ss */
function timeHms(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** ISO → locale 순서의 숫자 날짜 (ko "2026. 06. 04.", en-US "06/04/2026", es "04/06/2026"). */
export function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

/** ISO → locale 날짜 + 24h HH:mm */
export function formatDateTimeMinute(iso: string, locale: string): string {
  return `${formatDate(iso, locale)} ${timeHm(new Date(iso))}`;
}

/** 시작~종료 일시 구간. 종료가 없으면 "-". */
export function formatDateRange(
  startAt: string,
  endAt: string | null,
  locale: string,
): string {
  return `${formatDateTimeMinute(startAt, locale)} ~ ${endAt ? formatDateTimeMinute(endAt, locale) : "-"}`;
}

/** ISO → locale 날짜 + 24h HH:mm:ss */
export function formatDateTime(iso: string, locale: string): string {
  return `${formatDate(iso, locale)} ${timeHms(new Date(iso))}`;
}

/** ISO → 24h HH:mm:ss */
export function formatTimeHms(iso: string): string {
  return timeHms(new Date(iso));
}

/** ISO → "월 일 시:분" (짧은 월, 2자리 시각) — 기록 카드용. */
export function formatMonthDayTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 두 ISO 시각이 같은 로컬 날짜(연·월·일)인지. */
export function isSameLocalDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

/** ISO → datetime-local 값(yyyy-MM-ddTHH:mm). */
export function toDateTimeInputValue(iso: string): string {
  return toDateTimeLocal(new Date(iso));
}

/** 오늘 날짜(로컬 타임존 기준) ISO date. */
export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/**
 * 기기 벽시계 "YYYY-MM-DDTHH:mm:ss"(타임존 없음). 운동 저장 시 서버로 보내는 패턴 A 값 —
 * 잔디·스트릭·달력의 날짜가 이 벽시계에서 나오므로, UTC 변환(toISOString) 없이
 * 기기의 로컬 필드를 그대로 쓴다.
 */
export function toWallClockIso(input: number | Date): string {
  const d = typeof input === "number" ? new Date(input) : input;
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  );
}

/**
 * datetime ISO(오프셋 포함) → KST 기준 date-only "YYYY-MM-DD".
 * en-CA locale 포맷이 그대로 ISO 날짜 순서라 파싱 없이 바로 쓴다.
 * 폼 기본값처럼 "이 시각이 KST로 며칠인지"가 필요할 때 전용(단순 slice(0,10)은
 * 오프셋이 KST가 아니면 하루 밀릴 수 있어 부정확).
 */
export function toKstDateOnly(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

/** "YYYY-MM-DD" → locale 월·일 표기 (ko "6월 25일", en "June 25"). TZ 이슈 없이 파트로 생성. */
export function monthDayLabel(iso: string, locale: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, { month: "long", day: "numeric" });
}

/** "YYYY-MM-01" → locale 월 표기(ko "7월", en "July"). 캘린더 월 잔디 캡션 전용(연도 없이 월만). */
export function monthOnlyLabel(iso: string, locale: string): string {
  const [y, m] = iso.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(locale, { month: "long" });
}

/** "YYYY-MM-DD" → locale 순서의 숫자 날짜(연·월·일). formatDate와 출력형태는 같지만 date-only 입력 전용(TZ 이슈 없음). */
export function formatDateOnly(iso: string, locale: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

/** 증감량의 기준 대비 백분율(절대값, 정수 반올림). 기준이 0 이하면 0 — "지난달 대비 n%" 배지용. */
export function deltaPercent(delta: number, reference: number): number {
  return reference > 0 ? Math.round((Math.abs(delta) / reference) * 100) : 0;
}
