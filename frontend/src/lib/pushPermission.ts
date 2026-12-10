import { Capacitor } from "@capacitor/core";

/**
 * 화면이 판단에 쓰는 알림 권한 상태.
 * - granted: 허용됨
 * - prompt: OS가 아직 물어볼 수 있음(처음이거나, 한 번 거부해 rationale 상태)
 * - denied: OS가 더 이상 묻지 않음 — 휴대폰 설정에서만 켤 수 있음
 * - unsupported: 네이티브 앱이 아님(웹·PWA)
 * - unknown: 네이티브 앱이지만 OS 권한을 읽을 수 없음. Android 1.0.9~1.0.12 릴리스 빌드는 R8이
 *   Capacitor 권한 코드를 지워서 확인이 빈 값으로 풀리고, 요청은 OS 팝업 없이 영원히 멈춘다.
 *   이때는 요청하지 않고 토큰만 등록하며, 켜는 건 휴대폰 설정으로 안내한다.
 */
export type NotificationPermissionState = "granted" | "prompt" | "denied" | "unsupported" | "unknown";

/**
 * FirebaseMessaging의 receive 값을 화면용 상태로 줄인다.
 * Android 13+에서 한 번 거부하면 "prompt-with-rationale"이 되는데, 이때는 OS가 팝업을 한 번 더
 * 띄울 수 있으므로 prompt로 본다. 두 번째 거부부터 "denied"(다시 묻지 않음)다.
 */
export function normalizeNotificationPermission(
  receive: string | null | undefined,
): Exclude<NotificationPermissionState, "unsupported" | "unknown"> {
  if (receive === "granted") return "granted";
  if (receive === "denied") return "denied";
  return "prompt";
}

/**
 * 플러그인 객체를 async 함수의 반환값으로 넘기면 안 된다. Promise가 반환값의 `then`을 읽는 순간
 * Capacitor 플러그인 프록시가 그것을 네이티브 메서드 "then" 호출로 바꿔 버려서, 이 Promise는
 * 영원히 풀리지 않고 `"FirebaseMessaging.then()" is not implemented`만 남는다.
 * 그래서 모듈째 돌려주고 호출하는 쪽에서 꺼내 쓴다.
 */
function messagingModule() {
  return import("@capacitor-firebase/messaging");
}

/** 권한을 읽지 못하는 빌드는 결과 없이(undefined) 풀린다 — 그때는 unknown. */
function permissionFromResult(
  result: { receive?: string | null } | null | undefined,
): Exclude<NotificationPermissionState, "unsupported"> {
  if (!result?.receive) return "unknown";
  return normalizeNotificationPermission(result.receive);
}

/** 현재 알림 권한 상태를 조회한다. OS 팝업을 띄우지 않는다. */
export async function checkNotificationPermission(): Promise<NotificationPermissionState> {
  if (!Capacitor.isNativePlatform()) return "unsupported";
  const { FirebaseMessaging } = await messagingModule();
  return permissionFromResult(await FirebaseMessaging.checkPermissions());
}

/**
 * OS 알림 권한 팝업을 띄운다. 사용자가 "알림 받기"·토글을 누른 직후에만 호출한다.
 * 거부하면 OS가 다시 물을 수 있는지에 따라 prompt 또는 denied를 돌려준다.
 * 권한을 읽지 못하는 빌드(unknown)에서는 요청이 영원히 멈추므로 요청하지 않고 unknown을 돌려준다.
 */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!Capacitor.isNativePlatform()) return "unsupported";
  const { FirebaseMessaging } = await messagingModule();
  if (permissionFromResult(await FirebaseMessaging.checkPermissions()) === "unknown") return "unknown";
  return permissionFromResult(await FirebaseMessaging.requestPermissions());
}

/** 토큰을 등록해도 되는 상태 — FCM 토큰은 알림 권한 없이도 받을 수 있다. */
export function canRegisterPushToken(state: NotificationPermissionState): boolean {
  return state === "granted" || state === "unknown";
}

/** push_permission_result 이벤트 값 — OS 팝업 결과를 허용/거부 둘로 나눈다. */
export function permissionResultLabel(state: NotificationPermissionState): "granted" | "denied" {
  return state === "granted" ? "granted" : "denied";
}

// ── FCM 토큰 동기화 연결 ──────────────────────────────────────────
// 토큰 취득·서버 등록·tokenReceived 리스너는 FcmBootstrap 한곳이 맡는다(기존 경로).
// 권한을 막 허용한 화면은 이 연결로 FcmBootstrap에 동기화를 요청하고, 등록이 끝나면 알림을 받는다.

type TokenSyncHandler = (enableNotifications: boolean) => Promise<boolean>;

let tokenSyncHandler: TokenSyncHandler | null = null;
const tokenRegisteredListeners = new Set<() => void>();

/** FcmBootstrap이 로그인 중에 토큰 동기화 함수를 건다. 반환값으로 해제한다. */
export function setPushTokenSyncHandler(handler: TokenSyncHandler): () => void {
  tokenSyncHandler = handler;
  return () => {
    if (tokenSyncHandler === handler) tokenSyncHandler = null;
  };
}

/**
 * 토큰을 지금 등록하도록 요청한다. 등록(또는 이미 등록됨)이면 true,
 * 로그아웃 상태·권한 없음·FCM 실패면 false.
 */
export async function requestPushTokenSync({ enableNotifications = false } = {}): Promise<boolean> {
  const handler = tokenSyncHandler;
  if (!handler) return false;
  try {
    return await handler(enableNotifications);
  } catch {
    return false;
  }
}

/** 서버에 토큰이 등록될 때마다 호출된다(알림 설정 화면 새로고침용). 반환값으로 해제한다. */
export function onPushTokenRegistered(listener: () => void): () => void {
  tokenRegisteredListeners.add(listener);
  return () => {
    tokenRegisteredListeners.delete(listener);
  };
}

export function notifyPushTokenRegistered(): void {
  for (const listener of [...tokenRegisteredListeners]) {
    try {
      listener();
    } catch {
      // 구독자 오류가 다른 구독자·토큰 등록 흐름을 막지 않게 한다.
    }
  }
}

/** 이 기기에서 마지막으로 서버에 등록한 푸시 토큰. 로그아웃 때 등록을 해제하는 데 쓴다(메모리 전용). */
export type RegisteredPushToken = { token: string; platform: string };
let registeredPushToken: RegisteredPushToken | null = null;

export function rememberRegisteredPushToken(token: string, platform: string): void {
  registeredPushToken = { token, platform };
}

export function currentRegisteredPushToken(): RegisteredPushToken | null {
  return registeredPushToken;
}

/** 해제한 토큰이 그사이 새로 등록된 토큰과 같을 때만 지운다. */
export function forgetRegisteredPushToken(entry: RegisteredPushToken): void {
  if (registeredPushToken === entry) registeredPushToken = null;
}
