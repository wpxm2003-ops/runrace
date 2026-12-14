import type {
  WorkoutImportConflictWith,
  WorkoutImportItem,
  WorkoutImportResponse,
} from "@/lib/api/types";
import { toWallClockIso } from "@/lib/format";
import type { HealthConnectSession } from "@/lib/healthConnect";
import { clearBannerRowsCache } from "@/lib/healthConnectBannerCache";
import { localJson } from "@/lib/safeStorage";

/**
 * Health Connect 가져오기의 순수 로직과 기기별 상태(연결 여부·마지막 확인 시각·숨긴 항목).
 * 화면(HealthConnectImportSheet 등)과 분리해 테스트한다.
 */

/** 서버 한 요청 상한(WorkoutImportService.MAX_ITEMS)과 같다. */
export const IMPORT_BATCH_SIZE = 100;

/** 최근 며칠을 불러올지 — 연결 직후 백필과 배너 조회의 최대 범위. */
export const BACKFILL_DAYS = 30;

/**
 * 이보다 짧은 기록은 목록에 올리지 않는다. 워치를 잘못 눌러 생긴 몇십 m 기록이 "가져올 운동"으로
 * 쌓이지 않게.
 */
const MIN_IMPORT_DISTANCE_M = 100;

/**
 * 배너 조회는 마지막 확인 시각보다 조금 앞에서 시작한다. 삼성 헬스는 워치 기록을 폰으로 받은 뒤
 * Health Connect에 늦게 쓰기도 해서, 마지막 확인 직전에 끝난 운동이 나중에 나타날 수 있다.
 */
const LOOKBACK_OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 숨긴 항목 기록 상한 — 오래된 것부터 버린다. */
const MAX_DISMISSED = 500;

export function importKey(externalApp: string, externalId: string): string {
  return `${externalApp}\n${externalId}`;
}

/** 오프셋(초)으로 UTC 순간을 기기 벽시계 "YYYY-MM-DDTHH:mm:ss"로 바꾼다. */
export function wallClockAt(isoInstant: string, offsetSeconds: number | null): string {
  const ms = Date.parse(isoInstant);
  if (offsetSeconds == null) return toWallClockIso(new Date(ms));
  const shifted = new Date(ms + offsetSeconds * 1000);
  return shifted.toISOString().slice(0, 19);
}

/** Health Connect 세션 → 서버 가져오기 항목. 거리가 없거나 너무 짧으면 null. */
export function toImportItem(session: HealthConnectSession): WorkoutImportItem | null {
  if (session.distanceM == null || !Number.isFinite(session.distanceM)) return null;
  const distanceM = Math.round(session.distanceM);
  if (distanceM < MIN_IMPORT_DISTANCE_M) return null;
  return {
    externalId: session.id,
    externalApp: session.packageName,
    startedAt: session.startTime,
    startedAtLocal: wallClockAt(session.startTime, session.startZoneOffsetSeconds),
    endedAt: session.endTime,
    durationSec: Math.max(1, Math.round(session.durationSec)),
    distanceM,
    calories:
      session.calories != null && Number.isFinite(session.calories)
        ? Math.round(session.calories)
        : null,
  };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function mergeImportResponses(responses: WorkoutImportResponse[]): WorkoutImportResponse {
  return {
    imported: responses.flatMap((r) => r.imported),
    skipped: responses.flatMap((r) => r.skipped),
    conflicts: responses.flatMap((r) => r.conflicts),
    achievements: responses.flatMap((r) => r.achievements ?? []),
  };
}

/** "최근 N일 불러오기"가 읽기 시작할 시각 — 배너가 읽는 범위의 하한이기도 하다. */
export function backfillWindowStart(now: Date): Date {
  return new Date(now.getTime() - BACKFILL_DAYS * DAY_MS);
}

/** 배너가 Health Connect를 읽기 시작할 시각. */
export function bannerWindowStart(lastSyncedAt: string | null, now: Date): Date {
  const floor = backfillWindowStart(now).getTime();
  if (!lastSyncedAt) return new Date(floor);
  const last = Date.parse(lastSyncedAt);
  if (!Number.isFinite(last)) return new Date(floor);
  return new Date(Math.max(floor, last - LOOKBACK_OVERLAP_MS));
}

export type ImportRowStatus = "new" | "conflict" | "imported";

/** 목록 한 줄 — 가져올 수 있는 기록 또는 사용자 선택이 필요한 충돌. */
export type ImportRow = {
  key: string;
  session: HealthConnectSession;
  item: WorkoutImportItem;
  status: ImportRowStatus;
  reason?: "SAME_WORKOUT" | "TIME_OVERLAP";
  conflictWith?: WorkoutImportConflictWith[];
  /** 겹치는 상대가 같은 목록의 다른 앱 기록이라 바꾸기를 고를 수 없음. */
  conflictInBatch?: boolean;
};

/**
 * 미리보기 응답으로 목록을 만든다. 이미 가져온 기록·잘못된 기록·사용자가 숨긴 기록은 빠진다.
 * 최신 운동이 위로 오게 정렬한다.
 */
export function buildImportRows(
  sessions: HealthConnectSession[],
  preview: WorkoutImportResponse,
  dismissed: ReadonlySet<string>,
  includeImported = false,
): ImportRow[] {
  const byKey = new Map<string, { session: HealthConnectSession; item: WorkoutImportItem }>();
  for (const session of sessions) {
    const item = toImportItem(session);
    if (item) byKey.set(importKey(item.externalApp, item.externalId), { session, item });
  }
  const rows: ImportRow[] = [];
  for (const it of preview.imported) {
    const key = importKey(it.externalApp, it.externalId);
    const found = byKey.get(key);
    if (found && !dismissed.has(key)) rows.push({ key, ...found, status: "new" });
  }
  for (const c of preview.conflicts) {
    const key = importKey(c.externalApp, c.externalId);
    const found = byKey.get(key);
    if (!found || dismissed.has(key)) continue;
    rows.push({
      key,
      ...found,
      status: "conflict",
      reason: c.reason,
      conflictWith: c.conflictWith,
      conflictInBatch: c.conflictWith.some((w) => w.recordId == null),
    });
  }
  if (includeImported) {
    for (const skipped of preview.skipped) {
      if (skipped.reason !== "ROUTE_BACKFILL" || !skipped.externalApp || !skipped.externalId) continue;
      const key = importKey(skipped.externalApp, skipped.externalId);
      const found = byKey.get(key);
      if (found && !found.session.treadmill) rows.push({ key, ...found, status: "imported" });
    }
  }
  return rows.sort((a, b) => Date.parse(b.item.startedAt) - Date.parse(a.item.startedAt));
}

/** 충돌 항목에 "가져온 기록으로 바꾸기"를 적용한 요청 항목. */
export function withReplacement(row: ImportRow): WorkoutImportItem {
  const ids = (row.conflictWith ?? [])
    .map((w) => w.recordId)
    .filter((id): id is number => id != null);
  return { ...row.item, replaceWorkoutIds: ids };
}

/** 패키지 이름 → 사람이 읽는 앱 이름. 모르는 앱은 기기에서 읽은 이름, 그것도 없으면 패키지. */
const KNOWN_APPS: Record<string, string> = {
  "com.sec.android.app.shealth": "Samsung Health",
  "com.garmin.android.apps.connectmobile": "Garmin Connect",
  "com.strava": "Strava",
  "com.google.android.apps.fitness": "Google Fit",
  "com.fitbit.FitbitMobile": "Fitbit",
  "com.xiaomi.wearable": "Mi Fitness",
  "com.mi.health": "Mi Fitness",
  "com.huawei.health": "Huawei Health",
  "com.coros.coros": "COROS",
  "com.nike.plusgps": "Nike Run Club",
  "com.google.android.apps.healthdata": "Health Connect",
  "com.suunto.connectivity": "Suunto",
  "com.polar.polarflow": "Polar Flow",
  "com.runtastic.android": "adidas Running",
};

export function appDisplayName(packageName: string | null | undefined, label?: string | null): string {
  if (packageName && KNOWN_APPS[packageName]) return KNOWN_APPS[packageName];
  if (label && label.trim()) return label.trim();
  return packageName ?? "";
}

// ── 기기별 상태(사용자별 키) ─────────────────────────────────────────────

const connectedStore = (uid: string) => localJson<boolean>(`hc.connected.${uid}`);
const lastSyncStore = (uid: string) => localJson<string>(`hc.lastSyncedAt.${uid}`);
const dismissedStore = (uid: string) => localJson<string[]>(`hc.dismissed.${uid}`);

/** 이 기기에서 이 사용자가 Health Connect 연결을 켰는지(권한과 별개로 앱 안의 의사 표시). */
export function isHealthConnectLinked(uid: string): boolean {
  return connectedStore(uid).get() === true;
}

export function setHealthConnectLinked(uid: string, linked: boolean): void {
  clearBannerRowsCache();
  if (linked) {
    connectedStore(uid).set(true);
    return;
  }
  connectedStore(uid).remove();
  lastSyncStore(uid).remove();
  dismissedStore(uid).remove();
}

export function getLastSyncedAt(uid: string): string | null {
  return lastSyncStore(uid).get();
}

export function setLastSyncedAt(uid: string, at: Date): void {
  lastSyncStore(uid).set(at.toISOString());
  clearBannerRowsCache();
}

export function getDismissed(uid: string): Set<string> {
  return new Set(dismissedStore(uid).get() ?? []);
}

export function addDismissed(uid: string, keys: string[]): void {
  if (keys.length === 0) return;
  const current = dismissedStore(uid).get() ?? [];
  const merged = [...current.filter((k) => !keys.includes(k)), ...keys];
  dismissedStore(uid).set(merged.slice(-MAX_DISMISSED));
  clearBannerRowsCache();
}
