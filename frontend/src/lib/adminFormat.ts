/**
 * 관리자 화면(/sb) 공용 표시 규칙(순수 함수).
 */

/** 비율 칸 — "42% (5/12)". 분모가 0 이하면 null(0%로 보이면 안 된다). */
export function ratioLabel(num: number, den: number): string | null {
  if (den <= 0) return null;
  const percent = Math.round((num / den) * 100);
  return `${percent}% (${num}/${den})`;
}
