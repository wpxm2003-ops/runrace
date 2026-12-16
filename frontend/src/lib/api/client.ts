import type { User } from "firebase/auth";
import { Capacitor } from "@capacitor/core";
import { redirectToLogin } from "@/lib/auth";
import { auth } from "@/lib/firebase";
import {
  getAccessToken,
  getStoredAuthUid,
  storeAccessToken,
  clearAccessToken,
  currentAuthGeneration,
  isAuthStale,
  isAuthUserObserved,
  isLoggingOut,
} from "@/lib/accessToken";
import { compressImageForUpload } from "@/lib/compressImage";
import { localeEntryConfig, resolveEntryLocale } from "@/lib/i18n/localeEntry";
import { ApiError, StaleAuthError, parseAccountExists } from "./apiError";
import { returnPathForCurrentPage, showAccountConflict } from "@/lib/accountConflict";
import { apiErrorTexts } from "./errorTexts";

/** 웹(EC2+Nginx): 비우면 /api. 로컬 dev: 빈 문자열 → Next.js rewrite 프록시(/api/*) 경유 */
function resolveApiBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_API_BASE_URL;
  let base: string;
  if (raw === undefined) {
    base = "";
  } else {
    const trimmed = raw.trim();
    base = trimmed === "" ? "" : trimmed.replace(/\/$/, "");
  }

  // 웹에서는 현재 페이지와 다른 출처의 API를 직접 호출하지 않는다. www/non-www가
  // 섞이면 Authorization 헤더 때문에 CORS preflight가 발생할 수 있으므로, 항상
  // 같은 출처의 Nginx /api 프록시를 사용한다. Capacitor처럼 http(s) 출처가 아닌
  // 네이티브 환경은 설정된 절대 API 주소를 그대로 사용한다. Capacitor의 번들형
  // WebView도 http://localhost 출처를 쓰므로 프로토콜만으로 웹 여부를 판정하면 안 된다.
  if (
    typeof window !== "undefined"
    && !Capacitor.isNativePlatform()
    && (window.location.protocol === "http:" || window.location.protocol === "https:")
    && base
  ) {
    try {
      if (new URL(base).origin !== window.location.origin) return "";
    } catch {
      // Invalid values are left untouched so the subsequent request exposes the configuration error.
    }
  }

  return base;
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}

/**
 * Firebase getIdToken은 AbortSignal을 받지 않는다. 호출 자체를 취소할 수는 없지만, 기다리는
 * API 요청은 즉시 중단해 라이브 핑이 영구 pending으로 남지 않게 한다. 원 promise에는 양쪽
 * 핸들러를 붙여 나중에 실패해도 unhandled rejection이 생기지 않는다.
 */
export function waitForWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  throwIfAborted(signal);

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(abortReason(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function apiUrl(path: string): string {
  const apiBaseUrl = resolveApiBaseUrl();
  if (!path.startsWith("/")) {
    return `${apiBaseUrl}/${path}`;
  }
  return `${apiBaseUrl}${path}`;
}

/** 인증 없이 POST 요청을 보낸다 (카카오 로그인 등 공개 엔드포인트용). */
export async function publicPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal,
  });
  await throwIfNotOk(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return text.trim() ? (JSON.parse(text) as T) : (undefined as T);
}

/**
 * 저장된 자체 JWT를 우선 사용한다. 없거나 forceRefresh이면 Firebase 토큰으로 폴백.
 * forceRefresh=true는 JWT 만료 후 재발급 경로에서만 사용한다.
 */
/**
 * 요청을 시작할 때 잡은 인증 세대가 바뀌었거나 로그아웃 중이면 멈춘다. 오래된 작업의 취소라
 * 401·로그인 유도가 아니라 StaleAuthError로 던진다. 직접 토큰을 쓰는 요청(업로드·경품 이미지)도 쓴다.
 */
export function assertAuthCurrent(generation: number, user?: User): void {
  if (isAuthStale(generation)) throw new StaleAuthError();
  // 요청에 쓰는 User가 지금 Firebase 사용자가 아니면(로그아웃·계정 전환 뒤 남은 객체) 멈춘다.
  // signOut은 이전 User 객체의 캐시 토큰을 무효화하지 않으므로 세대만으로는 막지 못한다.
  // 인증 상태를 받기 전(앱 시작 직후·테스트)에는 대조할 기준이 없어 건너뛴다.
  if (user && isAuthUserObserved() && auth.currentUser?.uid !== user.uid) throw new StaleAuthError();
}

/**
 * 지금 인증 세대를 잡고 바로 확인한 뒤, 같은 세대인지 다시 확인하는 함수를 돌려준다.
 * 호출부는 `await` 바로 다음 줄(같은 실행 구간)에서 부른다 — 확인과 그 값을 쓰는 동작(전송·로그인
 * 유도·반환) 사이에 다른 작업이 끼어들지 않게. 거부(네트워크 오류 등)는 await가 먼저 던지므로
 * 원래 오류가 StaleAuthError로 바뀌지 않는다.
 */
export function authGuard(user: User): () => void {
  const generation = currentAuthGeneration();
  assertAuthCurrent(generation, user);
  return () => assertAuthCurrent(generation, user);
}

async function authHeaders(user: User, forceRefresh = false, signal?: AbortSignal) {
  throwIfAborted(signal);
  // 로그아웃 중에는 이전 계정 인증(저장 JWT·Firebase 토큰)으로 요청하지 않는다.
  const generation = currentAuthGeneration();
  assertAuthCurrent(generation, user);
  if (!forceRefresh) {
    const stored = getAccessToken();
    // localStorage JWT는 함께 저장한 Firebase UID가 호출자의 UID와 정확히 같을 때만 쓴다.
    // 계정 전환 직후의 낡은 비동기 요청이 새 계정 JWT로 전송되는 것을 막는다.
    if (stored && getStoredAuthUid() === user.uid) {
      return { "Content-Type": "application/json", Authorization: `Bearer ${stored}` };
    }
  }
  const idToken = await waitForWithSignal(user.getIdToken(forceRefresh), signal);
  // 토큰을 기다리는 사이 로그아웃이 시작됐으면 이전 계정 토큰을 돌려주지 않는다.
  assertAuthCurrent(generation, user);
  return { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` };
}

/** 같은 이메일 안내 창에서 "새 계정으로 시작"을 고른 교환 요청 표시(백엔드 FirebaseAuthFilter와 같은 이름). */
export const CREATE_NEW_ACCOUNT_HEADER = "X-Runrace-New-Account";

/**
 * 지금 화면 언어(백엔드 FirebaseAuthFilter와 같은 이름). 처음 가입할 때 서버가 이 언어로 닉네임과
 * 사용자 언어를 정한다 — 기기 언어 1순위(Accept-Language)와 화면 언어가 다를 수 있어서다. 기존 사용자에겐 무시된다.
 */
export const UI_LOCALE_HEADER = "X-Runrace-Locale";

function currentUiLocale(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return resolveEntryLocale(window.location.pathname, localeEntryConfig, window).locale;
  } catch {
    return null;
  }
}

export function postFirebaseLogin(firebaseToken: string, signal?: AbortSignal, createNewAccount = false) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${firebaseToken}`,
  };
  if (createNewAccount) headers[CREATE_NEW_ACCOUNT_HEADER] = "true";
  const uiLocale = currentUiLocale();
  if (uiLocale) headers[UI_LOCALE_HEADER] = uiLocale;
  return fetch(apiUrl("/api/auth/login"), { method: "POST", headers, cache: "no-store", signal });
}

/**
 * Firebase 토큰을 백엔드(/api/auth/login)에 보내 자체 JWT를 발급받아 저장한다.
 * 토큰 교환의 단일 출처(로그인 동기화·만료 재발급 공용). 에러는 호출부가 처리한다(여기선 삼키지 않음).
 *
 * <p>같은 이메일의 다른 방식 계정이 있어 서버가 가입을 멈추면(409) AccountExistsError를 던진다.
 * createNewAccount면 안내 창에서 "새 계정으로 시작"을 고른 재요청이라 표시 헤더를 붙이고,
 * 실패를 조용히 넘기지 않는다(새 계정이 실제로 생겼는지 호출부가 알아야 한다).
 */
export async function exchangeFirebaseTokenForJwt(
  user: User,
  forceRefresh = false,
  signal?: AbortSignal,
  opts: { createNewAccount?: boolean } = {},
): Promise<{ createdAt?: string } | undefined> {
  // 로그아웃 중에는 새 교환을 시작하지 않는다(signOut 전까지 currentUser가 이전 계정이라서).
  if (isLoggingOut()) return;
  // 이 교환이 시작된 인증 세대. 끝나기 전에 로그아웃이 시작되면 결과를 버린다.
  const generation = currentAuthGeneration();
  const firebaseToken = await waitForWithSignal(user.getIdToken(forceRefresh), signal);
  // 토큰을 기다리는 사이 로그아웃이 시작됐으면 교환 요청을 보내지 않는다.
  if (isAuthStale(generation)) return;
  const res = await postFirebaseLogin(firebaseToken, signal, opts.createNewAccount);
  if (res.status === 409 || (!res.ok && opts.createNewAccount)) {
    const text = await res.text().catch(() => "");
    // 응답을 기다리는 사이 로그아웃·계정 전환이 있었으면 이전 계정의 안내 창(같은 이메일)을 지금 화면에
    // 띄우지 않는다 — 그 창의 "원래 방법으로 로그인"은 현재 계정을 로그아웃시킨다.
    assertAuthCurrent(generation, user);
    const conflict = parseAccountExists(res.status, text);
    if (conflict) throw conflict;
    if (opts.createNewAccount) {
      throw new ApiError(res.status, `API ${res.status}: ${cleanErrorText(res.status, text)}`);
    }
  }
  if (res.ok) {
    const data = (await res.json()) as { accessToken?: string; firebaseUid?: string; createdAt?: string };
    throwIfAborted(signal);
    // 교환 응답이 돌아오는 사이 로그아웃/계정 전환이 일어날 수 있다. 요청 사용자와
    // 현재 Firebase 사용자, 백엔드가 확인한 UID가 모두 같고, 그사이 로그아웃이 시작되지
    // 않았을 때만 전역 JWT를 갱신한다(signOut이 끝나기 전엔 currentUser가 아직 이전 계정이다).
    if (
      generation === currentAuthGeneration()
      && !isLoggingOut()
      && data.accessToken
      && data.firebaseUid === user.uid
      && auth.currentUser?.uid === user.uid
    ) {
      storeAccessToken(data.accessToken, data.firebaseUid);
      return { createdAt: data.createdAt };
    }
  }
}

/** JWT 만료(401) 시 Firebase 토큰으로 새 JWT를 발급받아 저장한다. */
async function refreshAccessToken(
  user: User,
  signal?: AbortSignal,
): Promise<{ "Content-Type": string; Authorization: string }> {
  throwIfAborted(signal);
  // 호출자가 현재 저장 JWT의 소유자가 아니면 다른 계정 토큰을 지우거나 덮지 않는다.
  // 해당 Firebase User의 토큰으로만 한 번 재시도한다.
  if (getStoredAuthUid() !== user.uid) {
    return await authHeaders(user, true, signal);
  }
  clearAccessToken();
  try {
    await exchangeFirebaseTokenForJwt(user, true, signal);
  } catch {
    throwIfAborted(signal);
  }
  return await authHeaders(user, false, signal);
}

/** 이미지 multipart 업로드 공용 코어. 응답에서 responseField(url|key)를 꺼내 반환한다. */
export async function uploadMultipart(
  path: string,
  file: File,
  user: User,
  responseField: "url" | "key",
  opts?: { precompressed?: boolean },
): Promise<string> {
  // 토큰을 받기 전·후와 전송 직전에 인증 세대를 확인한다 — 로그아웃이 시작되면 이전 계정 토큰으로 보내지 않는다.
  const checkAuth = authGuard(user);
  const token = await user.getIdToken();
  checkAuth();
  // 압축을 기다리는 사이(= 전송 직전)에도 확인한다. 미리 압축했으면 토큰 확인 뒤 기다림이 없다.
  let uploadFile = file;
  if (!opts?.precompressed) {
    uploadFile = await compressImageForUpload(file);
    checkAuth();
  }
  const formData = new FormData();
  formData.append("file", uploadFile);
  // 업로드 중 로그아웃·계정 전환이 있었으면 결과(URL·키)를 돌려주지 않는다 — 호출부가 이어서
  // 이전 계정의 기록 생성·사진 변경을 하지 않게.
  const res = await fetch(apiUrl(path), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  checkAuth();
  if (!res.ok) {
    if (res.status === 413) throw new Error("upload_too_large");
    // 본문을 읽는 사이 로그아웃·계정 전환이 있었으면 401 본문이 로그인 유도로 이어지지 않게.
    const text = await res.text().catch(() => String(res.status));
    checkAuth();
    throw new Error(text);
  }
  // 헤더 뒤 본문이 늦게 오는 사이 계정이 바뀌었으면 이전 계정이 올린 URL·키를 돌려주지 않는다.
  const data = await res.json();
  checkAuth();
  const value = data?.[responseField];
  if (typeof value !== "string" || !value) throw new Error("upload_invalid_response");
  return value;
}

/** HTML 응답(nginx 오류 페이지 등)을 간결한 문자열로 변환한다. */
function cleanErrorText(status: number, text: string): string {
  if (text.trimStart().startsWith("<")) {
    return status >= 500 ? apiErrorTexts().serverError : `HTTP ${status}`;
  }
  return text;
}

/** 응답이 실패면 본문을 읽어 ApiError를 던진다(401 등 특수 처리가 없는 단순 경로용). */
async function throwIfNotOk(res: Response): Promise<void> {
  if (res.ok) return;
  const text = await res.text().catch(() => "");
  const conflict = parseAccountExists(res.status, text);
  if (conflict) throw conflict;
  throw new ApiError(res.status, `API ${res.status}: ${cleanErrorText(res.status, text)}`);
}

async function parseResponse<T>(res: Response): Promise<T> {
  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  if (!text.trim()) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

/**
 * 토큰 없이 익명으로 GET한다. 보는 사람에 따라 내용이 달라지는 공개 조회(운동 공유·레이스 운동
 * 목록)는 항상 이걸로 받는다 — 서버가 익명에게는 가져온(IMPORTED) 기록을 주지 않으므로 공개
 * 화면에 섞일 일이 없고, 인증 복원·토큰 재발급을 기다리지 않는다.
 */
export async function anonymousFetch<T>(path: string): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method: "GET",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  });
  await throwIfNotOk(res);
  return parseResponse<T>(res);
}

export async function publicFetch<T>(
  path: string,
  user?: User | null,
): Promise<T> {
  const url = apiUrl(path);
  const headers: Record<string, string> = { "Content-Type": "application/json" };

  // 저장된 JWT가 있으면 user 객체 없이도 인증 헤더를 즉시 구성한다.
  // → 콜드 스타트에서 Firebase 초기화 전에도 인증된 fetch 가능.
  const generation = currentAuthGeneration();
  const storedToken = getAccessToken();
  if (storedToken && (!user || getStoredAuthUid() === user.uid)) {
    headers.Authorization = `Bearer ${storedToken}`;
  } else if (user && !isLoggingOut()) {
    try {
      Object.assign(headers, await authHeaders(user));
    } catch (e) {
      // 토큰을 기다리는 사이 로그아웃이 시작됐으면 공개 조회는 익명으로 계속한다.
      if (!isAuthStale(generation)) throw e;
    }
  }
  // 인증 헤더를 준비하는 사이 로그아웃이 시작됐으면 이전 계정 헤더를 버리고 익명으로 보낸다.
  if (isAuthStale(generation)) delete headers.Authorization;

  const res = await fetch(url, { method: "GET", headers, cache: "no-store" });
  await throwIfNotOk(res);
  return parseResponse<T>(res);
}

export async function apiFetch<T>(
  path: string,
  opts: {
    method?: string;
    user?: User | null;
    body?: unknown;
    redirectOn401?: boolean;
    returnTo?: string;
    expectedStatus?: number;
    /** 응답이 오지 않는 요청을 끊는다. 뒤에 줄 서 있는 요청이 무한정 막히는 걸 막을 때 쓴다. */
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const redirectOn401 = opts.redirectOn401 !== false;
  const url = apiUrl(path);

  if (!opts.user) {
    if (redirectOn401) {
      redirectToLogin(opts.returnTo);
    }
    throw new ApiError(401, apiErrorTexts().loginRequired);
  }

  const method = opts.method ?? "GET";
  const body = opts.body ? JSON.stringify(opts.body) : undefined;

  // 요청을 시작한 인증 세대. 토큰 준비·전송·재시도 사이에 로그아웃이 시작되면 멈춘다.
  const checkAuth = authGuard(opts.user);
  let headers = await authHeaders(opts.user, false, opts.signal);
  checkAuth();
  let res = await fetch(url, { method, headers, body, cache: "no-store", signal: opts.signal });

  if (res.status === 401) {
    // JWT 만료 → Firebase로 새 JWT 발급 후 재시도
    checkAuth();
    headers = await refreshAccessToken(opts.user, opts.signal);
    checkAuth();
    res = await fetch(url, { method, headers, body, cache: "no-store", signal: opts.signal });
  }

  if (!res.ok) {
    // 재시도 응답을 기다리는 사이 로그아웃·계정 전환이 있었으면 로그인으로 보내지 않는다.
    // 오류 본문을 읽는 사이 로그아웃·계정 전환이 있었으면 이전 계정의 오류를 현재 화면에 넘기지 않는다.
    const text = await res.text().catch(() => "");
    checkAuth();
    if (res.status === 401) {
      if (redirectOn401) {
        redirectToLogin(opts.returnTo);
      }
      throw new ApiError(401, `API 401: ${cleanErrorText(401, text)} (${apiErrorTexts().loginRequired})`);
    }
    const conflict = parseAccountExists(res.status, text);
    if (conflict) {
      // Firebase 로그인은 됐는데 서버 계정이 없다(같은 이메일 다른 방식 계정) — 앱 재시작 등으로
      // 로그인 화면을 거치지 않았어도 어느 화면에서든 안내 창을 띄운다.
      showAccountConflict({
        kind: "firebase",
        providers: conflict.providers,
        returnTo: returnPathForCurrentPage(),
      });
      throw conflict;
    }
    throw new ApiError(res.status, `API ${res.status}: ${cleanErrorText(res.status, text)}`);
  }

  if (opts.expectedStatus !== undefined && res.status !== opts.expectedStatus) {
    checkAuth();
    throw new ApiError(res.status, `Unexpected API status: ${res.status}`);
  }

  // 응답 본문을 받는 사이 계정이 바뀌었으면 이전 계정 데이터(프로필·경품 결과 등)를 돌려주지 않는다 —
  // 호출부가 그 값을 새 계정의 캐시·화면에 쓰지 않게.
  const data = await parseResponse<T>(res);
  checkAuth();
  return data;
}
