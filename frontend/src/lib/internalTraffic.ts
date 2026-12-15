import type { User } from "firebase/auth";
import { ApiError } from "./api/apiError";
import { checkAdminAccess } from "./api/admin";
import { internalTrafficState, markInternalTraffic } from "./analytics";
import { localText } from "./safeStorage";

/** 운영자가 아니라고 확인된 마지막 계정 UID. 같은 계정이면 부팅마다 다시 묻지 않는다. */
const checkedUidStore = localText("runrace_internal_traffic_checked");

/**
 * 로그인한 계정이 운영자(/sb 권한자)면 이 기기를 GA4 내부 트래픽으로 표시한다.
 * 기기에 남기므로 그 뒤 로그아웃 상태나 다른 계정으로 쓴 방문도 내부로 빠진다(테스트 계정 포함).
 * 이미 판정된 기기(내부·운영자가 끔)와 운영자가 아니라고 확인된 계정은 서버에 묻지 않는다.
 * 네트워크 오류면 기록하지 않아 다음 부팅 때 다시 묻는다.
 */
export async function detectInternalTraffic(user: User, access?: Promise<void>): Promise<void> {
  if (internalTrafficState() !== "unknown") return;
  if (!access && checkedUidStore.get() === user.uid) return;
  try {
    await (access ?? checkAdminAccess(user));
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) checkedUidStore.set(user.uid);
    return;
  }
  if (internalTrafficState() === "unknown") await markInternalTraffic();
}
