import type { ImportRow } from "@/lib/healthConnectImport";

/**
 * 운동 화면 Health Connect 배너가 읽어 둔 목록의 메모리 캐시(설계 5.2 A).
 * 운동 화면에 들어올 때마다 Health Connect를 다시 읽고 미리보기를 POST하지 않도록 잠깐(60초) 들고 있는다.
 *
 * 메모리에만 둔다 — SWR 캐시는 키를 localStorage에 남기므로 쓰지 않는다(가져온 건강 데이터는
 * 기기 저장소에 남기지 않는다, 8ad95a7). 실패·빈 결과가 아닌 성공한 목록만 담고, 사용자(uid)가 다르면 쓰지 않는다.
 * 목록이 달라질 수 있는 일(운동 저장·가져오기·삭제 요청이 끝날 때, 숨기기·연결 해제·로그아웃)에선
 * clearBannerRowsCache로 비운다.
 */

export const BANNER_ROWS_TTL_MS = 60_000;

export type BannerRows = { start: Date; rows: ImportRow[] };

let cached: { uid: string; at: number; start: Date; rows: ImportRow[] } | null = null;
/** 같은 사용자의 읽기가 이미 도는 중이면 함께 기다린다(StrictMode 이중 effect·연달은 진입). */
let inFlight: { uid: string; promise: Promise<BannerRows> } | null = null;
/** 비운 뒤 끝난 이전 읽기가 캐시에 들어가지 않게 하는 세대. */
let generation = 0;

/**
 * uid의 배너 목록 — 60초 안에 읽은 게 있으면 그것을, 없으면 load로 읽어 담는다.
 * load가 실패하면 그대로 던지고 아무것도 담지 않는다.
 */
export function getBannerRows(uid: string, load: () => Promise<BannerRows>): Promise<BannerRows> {
  if (cached && cached.uid === uid && Date.now() - cached.at < BANNER_ROWS_TTL_MS) {
    return Promise.resolve({ start: cached.start, rows: cached.rows });
  }
  if (inFlight && inFlight.uid === uid) return inFlight.promise;

  const gen = generation;
  const promise = load().then(
    (result) => {
      if (gen === generation) cached = { uid, at: Date.now(), start: result.start, rows: result.rows };
      return result;
    },
  );
  const entry = { uid, promise };
  inFlight = entry;
  const settle = () => {
    if (inFlight === entry) inFlight = null;
  };
  promise.then(settle, settle);
  return promise;
}

/** 배너 목록 캐시를 비운다(진행 중인 읽기의 결과도 담지 않는다). */
export function clearBannerRowsCache(): void {
  generation++;
  cached = null;
  inFlight = null;
}
