import type { AdminInviteTotals } from "@/lib/api/admin";

/**
 * 관리자 대결 초대 카드 표시 규칙(순수 함수). 화면(/sb)과 테스트가 같은 규칙을 쓴다.
 */

/** 데려온 초대자 1명당 가입자 수 "1.5명". 초대자가 없으면 null(0으로 보이면 안 된다). */
export function invitesPerInviterLabel(totals: AdminInviteTotals): string | null {
  if (totals.inviters <= 0) return null;
  return `${(totals.invited / totals.inviters).toFixed(1)}명`;
}

/** 초대로 가입한 사람 중 그 레이스에 참가한 비율 "50% (1/2)". 가입자가 없으면 null. */
export function invitedJoinRateLabel(totals: AdminInviteTotals): string | null {
  if (totals.invited <= 0) return null;
  const percent = Math.round((totals.joinedInvitedRace / totals.invited) * 100);
  return `${percent}% (${totals.joinedInvitedRace}/${totals.invited})`;
}
