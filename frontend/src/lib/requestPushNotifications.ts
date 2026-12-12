import {
  checkNotificationPermission,
  pushSyncIsCurrent,
  requestNotificationPermission,
  requestPushTokenSync,
  type NotificationPermissionState,
} from "./pushPermission";

export type PushPermissionOutcome =
  | "granted"
  | "denied"
  | "unsupported"
  | "inactive"
  | "unknown"
  | "token_failed"
  | "network_failed";

type EnableResult = {
  outcome: PushPermissionOutcome;
  permission: NotificationPermissionState | null;
  prompted: boolean;
};

// 사용자 동작이 겹쳐도 OS 팝업을 한 번만 요청한다. 계정이 바뀌면 이전 시도는 등록하지 않는다.
let pendingPermission: {
  uid: string;
  result: Promise<{ permission: NotificationPermissionState; prompted: boolean }>;
} | null = null;

/** 사용자가 가이드·설정·사전 설명에서 알림 받기를 누른 경우의 공통 경로. */
export async function requestPushNotifications(uid: string): Promise<EnableResult> {
  if (!pushSyncIsCurrent(uid)) {
    const permission = await checkNotificationPermission();
    return { outcome: permission === "unsupported" ? "unsupported" : "inactive", permission, prompted: false };
  }
  if (pendingPermission && pendingPermission.uid !== uid) await pendingPermission.result;
  if (!pushSyncIsCurrent(uid)) return { outcome: "inactive", permission: null, prompted: false };
  pendingPermission ??= {
    uid,
    result: (async () => {
      const current = await checkNotificationPermission();
      const prompted = current === "prompt" && pushSyncIsCurrent(uid);
      const permission = prompted ? await requestNotificationPermission(current) : current;
      return { permission, prompted };
    })().finally(() => { pendingPermission = null; }),
  };
  const { permission, prompted } = await pendingPermission.result;
  if (!pushSyncIsCurrent(uid)) return { outcome: "inactive", permission, prompted };
  if (permission === "unsupported") return { outcome: "unsupported", permission, prompted };
  if (permission === "prompt" || permission === "denied") {
    return { outcome: "denied", permission, prompted };
  }
  const sync = await requestPushTokenSync(uid, permission, true);
  return { outcome: sync === "registered" ? permission : sync, permission, prompted };
}
