import { Capacitor, registerPlugin } from "@capacitor/core";
import type { LatLng } from "./workoutSessionModels";
import { hasRouteTime, validRouteCoordinates } from "./routePoint";
import { creditedSegmentMeters } from "./workoutPath";

/**
 * Health Connect 읽기 브리지(android/app/src/main/java/com/runrace/app/HealthConnectPlugin.kt).
 *
 * WebView가 원격 URL을 띄우므로 웹 배포가 APK보다 먼저 나간다. 플러그인이 없는 기존 APK에서는
 * "plugin_missing"(앱 업데이트 필요)으로, 웹·iOS에서는 "web"으로 돌려 호출부가 화면을 숨기게 한다.
 */
const HEALTH_CONNECT_PLUGIN = "HealthConnect";

/** 네이티브가 알려 주는 Health Connect 상태 + 브리지 자체가 없는 경우. */
export type HealthConnectStatus =
  | "available"
  | "not_installed"
  | "update_required"
  | "unsupported"
  | "plugin_missing"
  | "web";

export type HealthConnectPermissions = {
  exercise: boolean;
  distance: boolean;
  calories: boolean;
  all: boolean;
};

/** Health Connect에서 읽은 러닝 세션 하나(실외·러닝머신). */
export type HealthConnectSession = {
  id: string;
  packageName: string;
  /** 기기에 설치된 앱 이름. 앱이 지워졌으면 null. */
  appLabel: string | null;
  exerciseType: number;
  treadmill: boolean;
  title: string | null;
  /** ISO-8601 순간(UTC, 예: 2026-12-03T21:00:00Z). */
  startTime: string;
  endTime: string;
  /** 시작 시각의 UTC 오프셋(초). 기록한 앱이 주지 않으면 null. */
  startZoneOffsetSeconds: number | null;
  /** 일시정지를 뺀 운동 시간(초). */
  durationSec: number;
  /** 세션을 만든 앱이 쓴 거리 합(m). 없으면 null. */
  distanceM: number | null;
  calories: number | null;
};

type HealthConnectPlugin = {
  getStatus(): Promise<{
    status: Exclude<HealthConnectStatus, "plugin_missing" | "web">;
    sdkInt: number;
    exerciseRouteImport?: boolean;
  }>;
  checkHealthPermissions(): Promise<HealthConnectPermissions>;
  requestHealthPermissions(): Promise<HealthConnectPermissions>;
  revokeHealthPermissions(): Promise<void>;
  openInstall(): Promise<void>;
  openSettings(): Promise<void>;
  readRunningSessions(opts: { startTime: string; endTime?: string }): Promise<{
    sessions: HealthConnectSession[];
  }>;
  requestExerciseRoute(session: Pick<HealthConnectSession, "id" | "packageName" | "startTime" | "endTime">):
    Promise<{ path?: LatLng[] }>;
};

let plugin: HealthConnectPlugin | null = null;

function getPlugin(): HealthConnectPlugin {
  plugin ??= registerPlugin<HealthConnectPlugin>(HEALTH_CONNECT_PLUGIN);
  return plugin;
}

/** Android 앱(웹뷰)인지 — Health Connect 화면을 보여 줄지 판단하는 첫 관문. */
export function isHealthConnectPlatform(): boolean {
  return (
    typeof window !== "undefined" &&
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() === "android"
  );
}

export async function getHealthConnectStatus(): Promise<HealthConnectStatus> {
  if (!isHealthConnectPlatform()) return "web";
  if (!Capacitor.isPluginAvailable(HEALTH_CONNECT_PLUGIN)) return "plugin_missing";
  try {
    return (await getPlugin().getStatus()).status;
  } catch {
    return "unsupported";
  }
}

const NO_PERMISSIONS: HealthConnectPermissions = {
  exercise: false,
  distance: false,
  calories: false,
  all: false,
};

export async function checkHealthConnectPermissions(): Promise<HealthConnectPermissions> {
  try {
    return await getPlugin().checkHealthPermissions();
  } catch {
    return NO_PERMISSIONS;
  }
}

/** 권한 요청 화면을 띄운다. 거부·취소해도 예외 없이 현재 허용 상태를 돌려준다. */
export async function requestHealthConnectPermissions(): Promise<HealthConnectPermissions> {
  try {
    return await getPlugin().requestHealthPermissions();
  } catch {
    return checkHealthConnectPermissions();
  }
}

export async function revokeHealthConnectPermissions(): Promise<void> {
  try {
    await getPlugin().revokeHealthPermissions();
  } catch {
    /* 이미 해제됐거나 Health Connect가 없어진 경우 — 로컬 연결 상태만 지우면 된다 */
  }
}

export async function openHealthConnectInstall(): Promise<boolean> {
  try {
    await getPlugin().openInstall();
    return true;
  } catch {
    return false;
  }
}

export async function openHealthConnectSettings(): Promise<boolean> {
  try {
    await getPlugin().openSettings();
    return true;
  } catch {
    return false;
  }
}

export async function readRunningSessions(
  start: Date,
  end: Date = new Date(),
): Promise<HealthConnectSession[]> {
  const { sessions } = await getPlugin().readRunningSessions({
    startTime: start.toISOString(),
    endTime: end.toISOString(),
  });
  return sessions;
}

export async function supportsExerciseRouteImport(): Promise<boolean> {
  try {
    return isHealthConnectPlatform() && Capacitor.isPluginAvailable(HEALTH_CONNECT_PLUGIN)
      && (await getPlugin().getStatus()).exerciseRouteImport === true;
  } catch {
    return false;
  }
}

export async function requestExerciseRoute({ id, packageName, startTime, endTime }: HealthConnectSession) {
  try {
    const { path } = await getPlugin().requestExerciseRoute({ id, packageName, startTime, endTime });
    if (!Array.isArray(path) || path.length < 2 || path.length > 5000 ||
        !path.every((point, i) => validRouteCoordinates(point) && hasRouteTime(point) &&
          (i === 0 || point.t > path[i - 1].t!))) return null;
    if (!path.some((point, i) => {
      if (i === 0) return false;
      const distance = creditedSegmentMeters(path[i - 1], point);
      return distance > 0 && distance <= (point.t! - path[i - 1].t!) * 0.012;
    })) return null;
    return path.map(({ lat, lng, t, breakBefore }) => ({ lat, lng, t, ...(breakBefore === true && { breakBefore }) }));
  } catch {
    return null;
  }
}
