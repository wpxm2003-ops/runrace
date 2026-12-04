/**
 * 알림 탭(push_opened) 이벤트에 실을 알림 종류.
 *
 * 가져온(Health Connect) 운동의 승인 요청은 FCM type이 `workout.import_approval_request`다.
 * 그대로 GA4에 보내면 "이 사용자 주변에 워치 기록이 있다"는 건강 앱 연동 사실이 분석에 남으므로,
 * 분석에서는 일반 승인 요청과 같은 종류로 합친다. 푸시 라우팅(data.link)에는 쓰지 않는다.
 */
const MERGED_TYPES: Record<string, string> = {
  "workout.import_approval_request": "workout.approval_request",
};

export function pushTypeForAnalytics(type: string): string {
  return MERGED_TYPES[type] ?? type;
}
