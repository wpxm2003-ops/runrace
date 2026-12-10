import type { Analytics } from "firebase/analytics";
import { detectClientPlatform } from "./clientPlatform";
import { localText } from "./safeStorage";

/**
 * Firebase Analytics(웹 SDK) 이벤트 전송 헬퍼.
 * WebView 안에서 동작 — APK 재배포 없이 프론트 배포만으로 반영된다.
 * measurementId(NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID) 미설정 시 조용히 무시(no-op).
 * 분석은 best-effort — 실패해도 앱 흐름을 막지 않는다.
 *
 * 이벤트 목록·파라미터·발생 위치는 docs/analytics-events.md에 정리한다.
 */
type EventParams = Record<string, string | number | boolean>;

let analyticsPromise: Promise<Analytics | null> | null = null;

/**
 * 이 기기가 내부(운영자) 트래픽인지. "1"이면 내부, "0"이면 운영자가 표시를 끈 기기, 없으면 아직 모름.
 * 기기 단위로 남겨 운영자가 로그아웃한 뒤의 방문도 내부로 본다(internalTraffic.ts가 판정해 기록한다).
 */
const internalTrafficStore = localText("runrace_internal_traffic");

/** GA4 내부 트래픽 필터가 보는 이벤트 파라미터. GA4 관리 → 데이터 필터의 "Internal Traffic"이 이 값을 거른다. */
const INTERNAL_TRAFFIC_PARAMS = { traffic_type: "internal" } as const;

export type InternalTrafficState = "internal" | "opted_out" | "unknown";

export function internalTrafficState(): InternalTrafficState {
  const value = internalTrafficStore.get();
  return value === "1" ? "internal" : value === "0" ? "opted_out" : "unknown";
}

/**
 * 이 기기를 내부 트래픽으로 표시한다. 이미 초기화된 GA4에도 바로 적용해, 이 순간 뒤의 이벤트부터
 * traffic_type=internal이 붙는다.
 */
export async function markInternalTraffic(): Promise<void> {
  internalTrafficStore.set("1");
  try {
    const analytics = await getAnalyticsInstance();
    if (!analytics) return;
    const { setDefaultEventParameters } = await import("firebase/analytics");
    setDefaultEventParameters(INTERNAL_TRAFFIC_PARAMS);
  } catch {
    // 무시
  }
}

/**
 * 운영자가 이 기기의 내부 표시를 끈다(일반 사용자처럼 집계되는지 확인할 때). 이미 붙은 파라미터는
 * 지금 세션에 남으므로 새로고침해야 빠진다. 다시 판정해 켜지 않도록 "0"으로 남긴다.
 */
export function optOutInternalTraffic(): void {
  internalTrafficStore.set("0");
}

function getAnalyticsInstance(): Promise<Analytics | null> {
  if (analyticsPromise) return analyticsPromise;
  analyticsPromise = (async () => {
    if (typeof window === "undefined") return null;
    if (!process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID) return null;
    const { isSupported, initializeAnalytics, getAnalytics, setUserProperties } =
      await import("firebase/analytics");
    if (!(await isSupported())) return null;
    const { firebaseApp } = await import("./firebase");
    // 초기화 config에 platform을 실어 첫 이벤트(session_start 등)부터 앱/웹 구분이 붙게 한다.
    // 사용자 속성은 이후 이벤트에도 유지된다.
    const userProperties = { platform: detectClientPlatform() };
    try {
      return initializeAnalytics(firebaseApp, {
        config: {
          user_properties: userProperties,
          // 자동 page_view는 끄고 정제한 주소로 직접 보낸다(trackPageView). 첫 이벤트들도
          // 기록 ID·내부 경로 쿼리·프래그먼트가 빠진 주소를 쓰게 한다(sanitizeAnalyticsUrl).
          send_page_view: false,
          page_location: sanitizeAnalyticsUrl(window.location.href),
          page_referrer: sanitizeAnalyticsUrl(document.referrer),
          ...(internalTrafficState() === "internal" ? INTERNAL_TRAFFIC_PARAMS : {}),
        },
      });
    } catch {
      // 이미 다른 옵션으로 초기화됐으면(HMR 등) 기존 인스턴스에 속성만 덧붙인다.
      const analytics = getAnalytics(firebaseApp);
      setUserProperties(analytics, userProperties);
      return analytics;
    }
  })().catch(() => null);
  return analyticsPromise;
}

/** 몇 겹까지 URL 인코딩을 풀어 볼지. 그보다 깊으면 경로 전체를 버린다. */
const MAX_PATH_DECODES = 2;

/**
 * pathname의 URL 인코딩을 최대 2겹까지 푼다. 다 풀리지 않거나(3겹 이상) 잘못된 인코딩이면 null.
 * `/workouts%2F123`, `%2577orkouts` 같은 우회 표기도 같은 경로로 맞춘 뒤 판정하기 위해서다.
 */
function decodePath(raw: string): string | null {
  let current = raw;
  for (let round = 0; round <= MAX_PATH_DECODES; round++) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (next === current) return current;
    if (round === MAX_PATH_DECODES) return null;
    current = next;
  }
  return null;
}

/** 운동 상세·공유 경로(/workouts/{무엇이든}, 하위 경로·.html 포함) — 고정 템플릿으로 바꾼다. */
const WORKOUT_PATH = /\/workouts\/[^/]/i;
const WORKOUT_SHARE_PATH = /\/share(?:\.html)?\/?$/i;

/**
 * 식별자 세그먼트 — `_`로 바꾼다. 앱 라우트 이름(challenges·crew·report·edit·view·로케일 등)에는 숫자가
 * 없으므로 숫자가 하나라도 있으면 ID로 본다(/challenges/5, /crew/9.html, /training/report/123, 날짜·코드).
 * 숫자 없는 UUID와 Firebase UID 같은 긴 대소문자 혼합 토큰도 같은 취급.
 */
const DIGIT = /\d/;
const UUID_SEGMENT = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\.html)?$/i;
const OPAQUE_TOKEN_SEGMENT = /^(?=[^a-z]*[a-z])(?=[^A-Z]*[A-Z])[\w-]{20,}(?:\.html)?$/;

function isIdentifierSegment(segment: string): boolean {
  return DIGIT.test(segment) || UUID_SEGMENT.test(segment) || OPAQUE_TOKEN_SEGMENT.test(segment);
}

/**
 * 경로 정규화: 인코딩을 풀고 운동 경로는 템플릿으로, 그 밖의 식별자 세그먼트는 `_`로.
 * 풀 수 없으면 "/"(경로를 버림).
 */
function normalizeAnalyticsPath(rawPath: string): string {
  const decoded = decodePath(rawPath);
  if (decoded == null) return "/";
  // 브라우저 URL 파서처럼 탭·줄바꿈은 지우고 역슬래시는 '/'로 본 뒤 판정한다. 판정 뒤 pathname 대입에서야
  // 바뀌면 `/workouts%5C123`이 템플릿 검사를 비켜 가 /workouts/123으로 나간다.
  const path = decoded.replace(/[\t\n\r]/g, "").replace(/\\/g, "/");
  if (WORKOUT_PATH.test(path)) {
    return WORKOUT_SHARE_PATH.test(path) ? "/workouts/_/share" : "/workouts/_";
  }
  return path
    .split("/")
    .map((segment) => (isIdentifierSegment(segment) ? "_" : segment))
    .join("/");
}

/**
 * GA4로 넘겨도 되는 쿼리와 값 — 우리가 링크에 붙이는 고정 캠페인 코드만 남기고 나머지는 버린다
 * (return·id·inv·utm_content, 목록에 없는 값, 초대 링크의 `race:<id>` 같은 식별자 포함).
 * 출처: docs/marketing 초안(blind·dcinside), docs/analytics-events.md 유입 표(community·
 * runrace_web·home_intro·app_banner·invite), 런칭 글(disquiet·geeknews·launch·show_gn).
 * 새 캠페인 코드를 쓰려면 여기에 먼저 추가한다(docs/analytics-events.md).
 */
// 일반 객체가 아니라 Map이다 — `constructor`·`__proto__` 같은 쿼리 이름이 상속 속성으로 잡혀
// 예외가 나면 바깥 catch가 주소 전체를 버렸다. Map은 등록한 키만 돌려준다.
const ALLOWED_UTM_VALUES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["utm_source", new Set(["blind", "dc", "dcinside", "disquiet", "geeknews", "invite", "runrace_web"])],
  ["utm_medium", new Set(["community", "home_intro", "app_banner"])],
  ["utm_campaign", new Set(["launch", "show_gn"])],
]);

function isAllowedUtm(key: string, value: string): boolean {
  return ALLOWED_UTM_VALUES.get(key)?.has(value) ?? false;
}

/**
 * GA4 page_location·page_referrer용 주소.
 * - 경로 인코딩을 최대 2겹 풀어 정규화하고(역슬래시는 '/'로), 운동 상세·공유 경로는 `/workouts/_`·
 *   `/workouts/_/share` 템플릿으로, 그 밖의 경로는 식별자 세그먼트(숫자 포함·UUID·긴 토큰)를 `_`로 바꾼다
 *   (/challenges/5/edit → /challenges/_/edit). 더 깊거나 잘못된 인코딩이면 경로 전체를 버린다("/").
 * - 쿼리는 utm_source·utm_medium·utm_campaign만, 값이 고정 캠페인 코드 목록에 있을 때만 남긴다.
 *   로그인 복귀 경로(?return=/workouts/123)나 인코딩된 기록 주소가 새지 않게.
 * - 프래그먼트를 지운다.
 * 해석할 수 없는 값은 빈 문자열로 돌려준다(원문을 보내지 않는다).
 */
export function sanitizeAnalyticsUrl(href: string): string {
  if (!href) return "";
  try {
    const url = new URL(href);
    url.pathname = normalizeAnalyticsPath(url.pathname);
    // 대입하며 URL 파서가 경로를 또 바꿨는데(점 세그먼트 등) 다시 정제하면 달라진다면, 또는 경로를 바꿀 수
    // 없는 주소(mailto: 등)라면 원문이 남은 것이니 통째로 버린다.
    if (normalizeAnalyticsPath(url.pathname) !== decodePath(url.pathname)) return "";
    const kept = new URLSearchParams();
    url.searchParams.forEach((value, key) => {
      if (isAllowedUtm(key, value)) kept.append(key, value);
    });
    const search = kept.toString();
    url.search = search ? `?${search}` : "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

/**
 * 첫 화면의 document.referrer용. 다른 출처의 주소는 경로에 그쪽 서비스의 식별자(/members/alice 등)가
 * 있을 수 있고 우리 라우트 규칙으로는 가려낼 수 없으니 출처만 남긴다. 같은 출처면 sanitizeAnalyticsUrl.
 */
export function sanitizeReferrer(referrer: string, currentOrigin: string): string {
  if (!referrer) return "";
  try {
    const url = new URL(referrer);
    if (url.origin === currentOrigin) return sanitizeAnalyticsUrl(referrer);
    return url.origin === "null" ? "" : `${url.origin}/`;
  } catch {
    return "";
  }
}

/** 직전 화면의 원본 경로 — 중복 판정용으로 메모리에만 둔다(GA4로 보내지 않는다). */
let lastRawPath: string | null = null;
/** 직전 화면의 정제 주소 — 다음 화면의 page_referrer. */
let lastPageLocation: string | null = null;

/**
 * 화면을 옮길 때마다 부른다(AnalyticsBootstrap, 첫 화면 포함). 정제한 주소로 page_view를 직접
 * 보내고, 이후 이벤트의 page_location·page_referrer 기본값도 같은 값으로 맞춘다.
 *
 * 중복 판정은 정제 전 원본 경로(pathname)로 한다 — 서로 다른 두 기록 상세는 정제하면 같은
 * `/workouts/_`가 되지만 별개의 화면이다. 같은 경로에서 쿼리(UTM 등)만 바뀌거나 React가 effect를
 * 다시 실행한 경우는 새 page_view로 보지 않는다. 판정과 기록은 await 전에 동기로 끝낸다.
 * 첫 화면의 referrer는 document.referrer, 이후에는 직전 화면의 정제 주소다.
 * GA4 향상된 측정의 "브라우저 기록 기반 페이지 변경"은 코드로 끌 수 없어 GA4 관리 화면에서
 * 꺼야 한다(docs/analytics-events.md).
 */
export async function trackPageView(href: string, referrer: string): Promise<void> {
  let rawPath: string;
  try {
    rawPath = new URL(href).pathname;
  } catch {
    return;
  }
  if (rawPath === lastRawPath) return;
  lastRawPath = rawPath;
  const pageLocation = sanitizeAnalyticsUrl(href);
  const pageReferrer = lastPageLocation ?? sanitizeReferrer(referrer, new URL(href).origin);
  lastPageLocation = pageLocation;
  try {
    const analytics = await getAnalyticsInstance();
    if (!analytics) return;
    const { logEvent, setDefaultEventParameters } = await import("firebase/analytics");
    setDefaultEventParameters({ page_location: pageLocation, page_referrer: pageReferrer });
    logEvent(analytics, "page_view", { page_location: pageLocation, page_referrer: pageReferrer });
  } catch {
    // 무시
  }
}

/**
 * 앱 부팅 때 한 번 호출한다(AnalyticsBootstrap). 예전에는 첫 track() 호출 때야 초기화돼서,
 * 앱만 열고 이벤트 없이 나간 방문은 page_view·session_start가 없어 DAU에서 빠졌다.
 */
export async function initAnalytics(): Promise<void> {
  await getAnalyticsInstance();
}

/**
 * 가져온(Health Connect) 기록에 대한 이벤트는 보내지 않는다(개인정보처리방침 약속).
 * 호출부마다 거르지 않도록 여기서 한 번에 막는다.
 */
export async function track(name: string, params?: EventParams): Promise<void> {
  if (params?.workoutType === "IMPORTED") return;
  try {
    const analytics = await getAnalyticsInstance();
    if (!analytics) return;
    const { logEvent } = await import("firebase/analytics");
    logEvent(analytics, name, params);
  } catch {
    // 무시
  }
}

/** record_saved 트래킹용 거리 버킷. 경계 변경 시 한곳만 고치면 된다. */
export function distanceBucket(distanceKm: number): string {
  return distanceKm < 1 ? "under_1km" : distanceKm < 3 ? "1_3km" : distanceKm < 5 ? "3_5km" : "over_5km";
}

/**
 * 사용자 식별자 설정 — 이벤트를 유저 단위로 묶는다(Firebase UID). 로그인 순간뿐 아니라
 * 자동 로그인으로 세션이 복원될 때도(AnalyticsBootstrap) 호출되고, 로그아웃이면 null.
 */
export async function setAnalyticsUser(userId: string | null): Promise<void> {
  try {
    const analytics = await getAnalyticsInstance();
    if (!analytics) return;
    const { setUserId } = await import("firebase/analytics");
    setUserId(analytics, userId);
  } catch {
    // 무시
  }
}
