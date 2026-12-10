import { Capacitor } from "@capacitor/core";
import type { User } from "firebase/auth";
import { registerDeviceToken, setNotificationSetting } from "./api/push";
import {
  canRegisterPushToken,
  checkNotificationPermission,
  requestNotificationPermission,
} from "./pushPermission";

/**
 * - unknown: 앱이 권한을 읽지 못하는 빌드라 토큰만 등록했다. 켜는 건 휴대폰 설정으로 안내한다.
 */
export type PushPermissionOutcome = "granted" | "denied" | "unsupported" | "login_required" | "unknown";

/** 버튼 클릭 시 OS 권한 팝업을 요청하고 토큰을 등록한다. (네이티브 앱 전용) */
export async function requestPushNotifications(
  user: User | null,
): Promise<PushPermissionOutcome> {
  if (!user) return "login_required";
  if (!Capacitor.isNativePlatform()) return "unsupported";

  try {
    let state = await checkNotificationPermission();
    if (state === "prompt") state = await requestNotificationPermission();
    if (state === "unsupported") return "unsupported";
    if (!canRegisterPushToken(state)) return "denied";

    const { FirebaseMessaging } = await import("@capacitor-firebase/messaging");
    const { token } = await FirebaseMessaging.getToken();
    if (!token) return "denied";
    await registerDeviceToken(user, token, Capacitor.getPlatform());
    if (state === "granted") await setNotificationSetting(user, true);
    return state === "granted" ? "granted" : "unknown";
  } catch {
    return "denied";
  }
}
