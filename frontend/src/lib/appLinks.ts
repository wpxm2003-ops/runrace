/** Google Play 스토어의 RunRace Android 앱 주소(패키지 com.runrace.app). */
export const PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.runrace.app";

/**
 * 어디서 누른 설치 링크인지 꼬리표(referrer)를 붙인 Play 스토어 주소.
 *
 * Play Console의 획득 보고서가 referrer의 utm_source·utm_medium으로 설치 출처를 나눠 보여 준다.
 * 앱이 설치 후 이 값을 읽는 것(Play Install Referrer)은 APK 업데이트가 필요해 아직 하지 않는다.
 *
 * @param medium 링크 위치(예: home_intro, app_banner)
 * @param source 출처. 웹 화면 안 링크는 기본값 runrace_web
 */
export function playStoreUrl(medium: string, source = "runrace_web"): string {
  const referrer = `utm_source=${encodeURIComponent(source)}&utm_medium=${encodeURIComponent(medium)}`;
  return `${PLAY_STORE_URL}&referrer=${encodeURIComponent(referrer)}`;
}
