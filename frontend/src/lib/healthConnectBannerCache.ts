import type { ImportRow } from "@/lib/healthConnectImport";

/**
 * 운동 화면 Health Connect 배너가 읽어 둔 목록의 메모리 캐시(설계 5.2 A).
 * 운동 화면에 들어올 때마다 Health Connect를 다시 읽고 미리보기를 POST하지 않도록 잠깐(60초) 들고 있는다.
 *
 * 메모리에만 둔다 — SWR 캐시는 키를 localStorage에 남기므로 쓰지 않는다(가져온 건강 데이터는
 * 기기 저장소에 남기지 않는다, 8ad95a7). 성공한 읽기만(빈 목록 포함) 담고 실패는 담지 않으며, 사용자(uid)가 다르면 쓰지 않는다.
 * 목록이 달라질 수 있는 일(운동 저장·가져오기·삭제 요청이 끝날 때, 숨기기·연결 해제·로그아웃)에선
 * clearBannerRowsCache로 비운다.
 *
 * 앱이 백그라운드로 가면(화면이 가려지면) 비운다 — 새 운동은 대개 그동안 워치·건강 앱 동기화로
 * Health Connect에 들어온다. 돌아와 운동 화면에 들어오면 60초가 안 지났어도 다시 읽는다.
 */

export const BANNER_ROWS_TTL_MS = 60_000;

export type BannerRows = { start: Date; rows: ImportRow[] };

let cached: { uid: string; at: number; start: Date; rows: ImportRow[] } | null = null;
/**
 * 같은 사용자의 읽기가 이미 도는 중이면 함께 기다린다(StrictMode 이중 effect·연달은 진입).
 * 시작한 지 TTL이 지난 읽기(응답 없이 멈춘 미리보기 요청 등)에는 붙지 않고 새로 읽는다.
 */
let inFlight: { uid: string; startedAt: number; promise: Promise<BannerRows> } | null = null;
/** 내 기록·숨김 목록처럼 분류가 달라지는 일의 세대 — 그 전에 시작한 읽기를 기다리던 쪽은 다시 읽는다. */
let dataGeneration = 0;
/** 캐시를 비운 세대(백그라운드 전환 포함) — 그 전에 시작한 읽기는 캐시에 담지 않는다. */
let cacheGeneration = 0;

/**
 * uid의 배너 목록 — 60초 안에 읽은 게 있으면 그것을, 없으면 load로 읽어 담는다.
 * load가 실패하면 그대로 던지고 아무것도 담지 않는다.
 */
export function getBannerRows(uid: string, load: () => Promise<BannerRows>): Promise<BannerRows> {
  listenForBackground();
  if (cached && cached.uid === uid && Date.now() - cached.at < BANNER_ROWS_TTL_MS) {
    return Promise.resolve({ start: cached.start, rows: cached.rows });
  }
  if (inFlight && inFlight.uid === uid && Date.now() - inFlight.startedAt < BANNER_ROWS_TTL_MS) {
    return inFlight.promise;
  }

  const dataGen = dataGeneration;
  const cacheGen = cacheGeneration;
  const promise = load().then((result): BannerRows | Promise<BannerRows> => {
    // 읽는 사이 운동 저장·가져오기·삭제 등이 끝났으면 이 결과는 바뀌기 전 분류다 — 기다리던 배너에
    // 넘기지 않고 다시 읽는다(떠났다 다시 들어온 화면이 이전 방문의 읽기를 함께 기다린 경우 포함).
    if (dataGen !== dataGeneration) return getBannerRows(uid, load);
    if (cacheGen === cacheGeneration) {
      cached = { uid, at: Date.now(), start: result.start, rows: result.rows };
    }
    return result;
  });
  const entry = { uid, startedAt: Date.now(), promise };
  inFlight = entry;
  const settle = () => {
    if (inFlight === entry) inFlight = null;
  };
  promise.then(settle, settle);
  return promise;
}

/**
 * 배너 목록이 달라질 수 있는 일이 있었다 — 캐시를 비우고, 진행 중인 읽기를 기다리던 배너는 다시 읽게 한다.
 */
export function clearBannerRowsCache(): void {
  dataGeneration++;
  dropCachedRows();
}

/** 담아 둔 목록만 버린다(진행 중인 읽기의 결과도 담지 않지만, 기다리던 배너에는 그대로 넘긴다). */
function dropCachedRows(): void {
  cacheGeneration++;
  cached = null;
  inFlight = null;
}

let listening = false;

/** 화면이 가려지면 캐시를 비운다(처음 읽을 때 한 번만 건다 — 서버 렌더·테스트 환경에선 document가 없을 수 있다). */
function listenForBackground(): void {
  if (listening || typeof document === "undefined") return;
  listening = true;
  document.addEventListener("visibilitychange", () => {
    // 분류가 바뀐 게 아니라 새 운동이 들어올 수 있을 뿐이다 — 백그라운드에서 다시 읽지 않게 버리기만 한다.
    if (document.visibilityState === "hidden") dropCachedRows();
  });
}
