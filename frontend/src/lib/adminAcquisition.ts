import type { AdminAcquisitionRow } from "@/lib/api/admin";

/**
 * 관리자 가입 경로 표 표시 규칙(순수 함수). 화면(/sb)과 테스트가 같은 규칙을 쓴다.
 */

/** 경로 칸 — 출처는 그대로, referrer는 도메인 뒤에 표시, 나머지는 설명 문구. */
export function acquisitionChannelLabel(row: AdminAcquisitionRow): string {
  switch (row.kind) {
    case "source":
      return row.source ?? "-";
    case "referral":
      return `${row.source ?? "-"} (링크 유입)`;
    case "direct":
      return "직접 유입";
    case "unreported":
      return "기록 없음";
  }
}

/** 매체 칸. 출처 행이 아니거나 값이 없으면 "-". */
export function acquisitionMediumLabel(row: AdminAcquisitionRow): string {
  if (row.kind === "referral") return "referral";
  return row.medium ?? "-";
}

/**
 * 7일 안 첫 운동 비율 — 7일이 지나 판정이 끝난 가입자 기준 "50% (1/2)".
 * 판정 끝난 가입자가 없으면 null(0%로 보이면 안 된다).
 */
export function firstWorkoutRateLabel(row: AdminAcquisitionRow): string | null {
  if (row.eligible <= 0) return null;
  const percent = Math.round((row.firstWorkout7dEligible / row.eligible) * 100);
  return `${percent}% (${row.firstWorkout7dEligible}/${row.eligible})`;
}
