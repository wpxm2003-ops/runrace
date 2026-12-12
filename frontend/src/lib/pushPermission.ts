import { Capacitor } from "@capacitor/core";
import { isLoggingOut } from "./accessToken";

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
): Exclude<NotificationPermissionState, "unsupported"> {
  if (receive === "granted") return "granted";
  if (receive === "denied") return "denied";
  if (receive === "prompt" || receive === "prompt-with-rationale") return "prompt";
  return "unknown";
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
  return normalizeNotificationPermission(result?.receive);
}

/** 현재 알림 권한 상태를 조회한다. OS 팝업을 띄우지 않는다. */
export async function checkNotificationPermission(): Promise<NotificationPermissionState> {
  if (!Capacitor.isNativePlatform()) return "unsupported";
  try {
    const { FirebaseMessaging } = await messagingModule();
    return permissionFromResult(await FirebaseMessaging.checkPermissions());
  } catch {
    return "unknown";
  }
}

/**
 * OS 알림 권한 팝업을 띄운다. 사용자가 "알림 받기"·토글을 누른 직후에만 호출한다.
 * 거부하면 OS가 다시 물을 수 있는지에 따라 prompt 또는 denied를 돌려준다.
 * 현재 권한을 확인해 OS가 물어볼 수 있을 때만 요청한다.
 */
export async function requestNotificationPermission(
  permission: NotificationPermissionState,
): Promise<NotificationPermissionState> {
  if (permission !== "prompt") return permission;
  try {
    const { FirebaseMessaging } = await messagingModule();
    return permissionFromResult(await FirebaseMessaging.requestPermissions());
  } catch {
    return "unknown";
  }
}

/** 토큰을 등록해도 되는 상태 — FCM 토큰은 알림 권한 없이도 받을 수 있다. */
export function canRegisterPushToken(state: NotificationPermissionState): boolean {
  return state === "granted" || state === "unknown";
}

/** OS 응답을 기록한다. 확인 불가는 사용자 거부와 구분한다. */
export function permissionResultLabel(
  state: NotificationPermissionState,
): "granted" | "denied" | "unknown" {
  if (state === "granted") return "granted";
  return state === "unsupported" || state === "unknown" ? "unknown" : "denied";
}

export type PushTokenSyncResult = "registered" | "inactive" | "token_failed" | "network_failed";

type TokenSyncHandler = (enableNotifications: boolean) => Promise<PushTokenSyncResult>;

let activeSync: { uid: string; handler: TokenSyncHandler } | null = null;
let syncPaused = false;
const tokenRegisteredListeners = new Set<() => void>();

/** FcmBootstrap이 로그인 계정마다 토큰 동기화 함수를 등록한다. */
export function setPushTokenSyncHandler(uid: string, handler: TokenSyncHandler): () => void {
  const registration = { uid, handler };
  activeSync = registration;
  return () => {
    if (activeSync === registration) activeSync = null;
  };
}

export function pushSyncIsCurrent(uid: string): boolean {
  return !syncPaused && !isLoggingOut() && activeSync?.uid === uid;
}

export async function requestPushTokenSync(
  uid: string,
  permission: "granted" | "unknown",
  enableNotifications = false,
): Promise<PushTokenSyncResult> {
  const sync = activeSync;
  if (!sync || !pushSyncIsCurrent(uid)) return "inactive";
  const result = await sync.handler(permission === "granted" && enableNotifications);
  return activeSync === sync && pushSyncIsCurrent(uid) ? result : "inactive";
}

/** 계정 변경 시 이전 등록 응답을 기다린 뒤 새 계정의 토큰 소유권을 저장한다. */
let pendingWrite: Promise<unknown> | null = null;

export function queuePushWrite<T>(write: () => Promise<T>): Promise<T> {
  const result = pendingWrite ? pendingWrite.catch(() => {}).then(write) : write();
  const queued = result.finally(() => {
    if (pendingWrite === queued) pendingWrite = null;
  });
  pendingWrite = queued;
  return queued;
}

export function pausePushTokenSync(): { pending: Promise<unknown> | null; resume: () => void } {
  syncPaused = true;
  return { pending: pendingWrite, resume: () => { syncPaused = false; } };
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
export type RegisteredPushToken = { token: string; platform: string; uid: string };
let registeredPushToken: RegisteredPushToken | null = null;

export function rememberRegisteredPushToken(token: string, platform: string, uid: string): void {
  registeredPushToken = { token, platform, uid };
}

export function currentRegisteredPushToken(uid?: string): RegisteredPushToken | null {
  if (uid && registeredPushToken?.uid !== uid) return null;
  return registeredPushToken;
}

/** 해제한 토큰이 그사이 새로 등록된 토큰과 같을 때만 지운다. */
export function forgetRegisteredPushToken(entry: RegisteredPushToken): void {
  if (registeredPushToken === entry) registeredPushToken = null;
}
