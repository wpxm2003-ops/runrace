"use client";

const STORAGE_KEY = "runrace_swr_cache";

type CacheEntry = { data: unknown };

const VOLATILE_LIST_PREFIXES = [
  "challenges-page",
  "challenges-mine-page",
  "crew-races",
] as const;

/**
 * 보는 사람에 따라 내용이 달라지는 응답 — 가져온(Health Connect) 기록이 소유자·레이스 구성원에게만
 * 들어 있다. 기기에 남기면 로그아웃·계정 전환 뒤나 서버 권한 변경 뒤에도 다시 그려질 수 있어서
 * localStorage에 저장하지 않는다. 예전 버전이 저장해 둔 항목도 불러올 때 이 규칙으로 버려진다.
 */
const PRIVATE_RESPONSE_PATTERNS = [
  /@"(?:personal-running|weekly-goal)",/,
  // Drop legacy numeric block responses and current account-scoped NSM data.
  /@"(?:nsm-block-report|nsm-my-report|nsm-weekly-progress|training-plan)",/,
  // ["workout-share", id] — useWorkoutShare(api/workoutHooks.ts)
  /@"workout-share",/,
  // ["workouts", "range", uid, from, to] — moving date windows stay in memory.
  /@"workouts","range",/,
  // ["challenge", id, "workouts", cursor] — useChallengeWorkouts(api/challengeHooks.ts)
  // (예전 버전의 uid·public·member 키 포함)
  /@"challenge",[^,]*,"workouts",/,
  // ["challenge", id, "pending-approvals" | "rejected-approvals", uid] — useApprovalCards(api/challengeHooks.ts)
  /@"challenge",[^,]*,"(?:pending|rejected)-approvals",/,
] as const;

/** Server-side batches can remove races, so race lists must not survive an app restart. */
export function isPersistentSwrCacheKey(key: string): boolean {
  if (PRIVATE_RESPONSE_PATTERNS.some((pattern) => pattern.test(key))) return false;
  return !VOLATILE_LIST_PREFIXES.some((prefix) => key.includes(`@"${prefix}",`));
}

/** 지금 앱이 쓰는 provider 캐시. 로그아웃 때 비우려고 잡아 둔다. */
let activeCache: Map<string, CacheEntry> | null = null;

/**
 * 로그아웃 때 부른다. SWR 메모리 캐시와 localStorage 지속 캐시를 함께 비운다 — 다음 사람이
 * 같은 기기에서 이전 계정의 기록(가져온 기록 포함)을 보지 않게.
 * 화면에 붙어 있는 훅에 먼저 알리고(appMutate) 나서 저장소를 지운다.
 */
export async function clearSwrCaches(notify?: () => Promise<unknown>): Promise<void> {
  try {
    await notify?.();
  } catch {
    // 알림 실패와 무관하게 저장소는 비운다
  }
  activeCache?.clear();
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

/**
 * SWR 영구 캐시 프로바이더 (localStorage 기반).
 *
 * - 앱 시작 시 이전 데이터를 즉시 표시 → 스켈레톤 없음
 * - SWR이 항상 백그라운드 재검증하므로 변경사항은 ~200ms 내 반영
 * - data만 저장 (error·isValidating은 저장 안 함 → 복원 후 clean state)
 */
export function createSwrCacheProvider(): Map<string, CacheEntry> {
  if (typeof window === "undefined") return new Map();

  let map: Map<string, CacheEntry> = new Map();

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const entries = JSON.parse(raw) as [string, CacheEntry][];
      const kept = entries.filter(([key]) => isPersistentSwrCacheKey(key));
      map = new Map(kept);
      // 걸러낸 항목(예전 버전이 저장한 공유·레이스 운동 목록 등)이 있으면 바로 다시 써서,
      // 다음 저장 전에 앱이 꺼져도 기기에 남지 않게 한다.
      if (kept.length !== entries.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
    }
  } catch {}

  function persist() {
    try {
      const entries: [string, CacheEntry][] = [];
      for (const [key, value] of map.entries()) {
        if (!isPersistentSwrCacheKey(key)) continue;
        // error나 undefined data는 저장하지 않는다
        if ((value as { data?: unknown })?.data !== undefined) {
          entries.push([key, { data: (value as { data: unknown }).data }]);
        }
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // localStorage 용량 초과 등 — 조용히 무시
    }
  }

  // Capacitor WebView에서는 pagehide + visibilitychange로 저장 타이밍을 잡는다
  activeCache = map;
  window.addEventListener("pagehide", persist);
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persist();
  });

  return map;
}
