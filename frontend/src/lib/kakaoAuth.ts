import { Capacitor } from "@capacitor/core";
import { deleteApp, initializeApp } from "firebase/app";
import { inMemoryPersistence, initializeAuth, signInWithCustomToken, updateCurrentUser } from "firebase/auth";
import { auth } from "./firebase";
import { publicPost, exchangeFirebaseTokenForJwt, postFirebaseLogin, waitForWithSignal } from "./api/client";
import { safeReturnPath } from "./authLogin";
import { currentAuthGeneration, isAuthStale, storeAccessToken } from "./accessToken";
import { nativeNavigate } from "./nativeNav";
import { isAccountExistsError, StaleAuthError } from "./api/apiError";
import { showAccountConflict } from "./accountConflict";
import { isFirstUseNewCredential } from "./firstUsePreferences";

/** 네이티브 앱 복귀용 커스텀 스킴 — 카카오 OAuth redirect_uri로는 사용 불가(KOE006) */
export const KAKAO_NATIVE_CALLBACK_SCHEME = "com.runrace.app://kakao/callback";

/** 네이티브 OAuth 시 state에 붙이는 접두사 (인앱 브라우저 → 앱 복귀 판별) */
export const KAKAO_NATIVE_STATE_PREFIX = "native:";

/** 카카오 OAuth 콜백 URI — 웹·앱 모두 등록된 https URL 사용 */
export function kakaoRedirectUri(): string {
  if (typeof window === "undefined") return "";
  return `${window.location.origin}/kakao/callback`;
}

export function isNativeKakaoOAuthState(state: string | null | undefined): boolean {
  return !!state?.startsWith(KAKAO_NATIVE_STATE_PREFIX);
}

const ATTEMPT_KEY = "runrace_kakao_attempt";
const ATTEMPT_MAX_AGE_MS = 15 * 60_000;
export const KAKAO_CALLBACK_TIMEOUT_MS = 20_000;

type KakaoAttempt = { state: string; returnTo: string; startedAt: number; consumed: boolean };

function currentAttempt(): KakaoAttempt | null {
  try {
    return JSON.parse(sessionStorage.getItem(ATTEMPT_KEY) ?? "null") as KakaoAttempt | null;
  } catch {
    return null;
  }
}

export function kakaoRetryDestination(): string {
  return safeReturnPath(currentAttempt()?.returnTo);
}

export function consumeKakaoAttempt(state: string | null): string | null {
  const attempt = currentAttempt();
  if (!attempt || attempt.consumed || attempt.state !== state || Date.now() - attempt.startedAt > ATTEMPT_MAX_AGE_MS) return null;
  try {
    sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify({ ...attempt, consumed: true }));
  } catch {
    return null;
  }
  return safeReturnPath(attempt.returnTo);
}

/** 인앱 브라우저 콜백 페이지 → 앱 WebView로 code 전달 */
export function buildNativeKakaoCallbackUrl(params: {
  code?: string | null;
  error?: string | null;
  state?: string | null;
}): string {
  const url = new URL(KAKAO_NATIVE_CALLBACK_SCHEME);
  if (params.code) url.searchParams.set("code", params.code);
  if (params.error) url.searchParams.set("error", params.error);
  if (params.state) url.searchParams.set("state", params.state);
  return url.toString();
}

/** 카카오 로그인 OAuth URL 생성 */
function kakaoLoginUrl(state: string): string {
  const restApiKey = process.env.NEXT_PUBLIC_KAKAO_REST_API_KEY ?? "";
  const redirectUri = kakaoRedirectUri();
  const url = new URL("https://kauth.kakao.com/oauth/authorize");
  url.searchParams.set("client_id", restApiKey);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  return url.toString();
}

function parseOAuthCallback(url: string): {
  code: string | null;
  error: string | null;
  state: string | null;
} {
  const q = url.indexOf("?");
  if (q < 0) return { code: null, error: null, state: null };
  const params = new URLSearchParams(url.slice(q + 1));
  return {
    code: params.get("code"),
    error: params.get("error"),
    state: params.get("state"),
  };
}

export function isNativeKakaoCallbackUrl(url: string): boolean {
  return url.startsWith(KAKAO_NATIVE_CALLBACK_SCHEME);
}

/**
 * App Links로 앱이 직접 가로챈 https 콜백인지 판별.
 * 카카오톡 간편로그인 시 외부 브라우저로 새던 https 콜백을 앱이 바로 받는다.
 */
export function isHttpsKakaoCallbackUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      (u.protocol === "https:" || u.protocol === "http:") &&
      u.pathname.startsWith("/kakao/callback")
    );
  } catch {
    return false;
  }
}

let routedState: string | null = null;

/**
 * 네이티브 앱 OAuth 콜백 복귀 시 로그인 완료. appUrlOpen 리스너에서 호출한다.
 * - com.runrace.app://kakao/callback (인앱 브라우저 → 커스텀 스킴 바운스)
 * - https://runrace.co.kr/kakao/callback (App Links로 앱이 직접 수신)
 */
export async function processKakaoOAuthReturn(url: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  const isCustom = isNativeKakaoCallbackUrl(url);
  const isHttps = isHttpsKakaoCallbackUrl(url);
  // https 콜백은 네이티브 OAuth(state=native:)일 때만 처리 (일반 웹 링크 오작동 방지)
  if (isHttps && !isNativeKakaoOAuthState(parseOAuthCallback(url).state)) return false;
  if (!isCustom && !isHttps) return false;
  const { code, error, state } = parseOAuthCallback(url);
  const attempt = currentAttempt();
  if (!state || state === routedState || state !== attempt?.state || attempt.consumed) return true;
  routedState = state;
  void import("@capacitor/browser").then(({ Browser }) => Browser.close()).catch(() => {});
  const params = new URLSearchParams({ state });
  if (error) params.set("error", error);
  else if (code) params.set("code", code);
  nativeNavigate(`/kakao/callback?${params}`, { replace: true });
  return true;
}

/** 카카오 로그인 시작. 네이티브는 인앱 브라우저, 웹은 페이지 이동. */
export async function startKakaoLogin(returnTo?: string | null): Promise<void> {
  const native = Capacitor.isNativePlatform();
  const state = (native ? KAKAO_NATIVE_STATE_PREFIX : "") + crypto.randomUUID();
  sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify({
    state, returnTo: safeReturnPath(returnTo), startedAt: Date.now(), consumed: false,
  } satisfies KakaoAttempt));

  if (native) {
    const { Browser } = await import("@capacitor/browser");
    await Browser.open({ url: kakaoLoginUrl(state) });
    return;
  }

  window.location.href = kakaoLoginUrl(state);
}

export function isKakaoNative() {
  return Capacitor.isNativePlatform();
}
/**
 * 카카오 로그인이 같은 이메일 안내(409)로 멈췄으면 안내 창을 띄우고 true.
 * 카카오 인가 코드는 이미 썼으므로 이어갈 보류 가입 토큰이 있어야 한다.
 */
export function showKakaoAccountConflict(e: unknown, returnTo: string): boolean {
  if (!isAccountExistsError(e) || !e.pendingSignupToken) return false;
  showAccountConflict({
    kind: "kakao",
    providers: e.providers,
    returnTo,
    pendingSignupToken: e.pendingSignupToken,
  }, { replace: true });
  return true;
}

/**
 * 카카오 콜백 페이지(웹)에서 호출.
 * authorization code → 백엔드 → Firebase Custom Token → Firebase 세션 생성.
 * 같은 이메일의 다른 방식 계정이 있으면 AccountExistsError(보류 가입 토큰 포함)를 던진다.
 */
export async function completeKakaoLogin(code: string, signal: AbortSignal, onCommit?: () => void) {
  const previousUser = auth.currentUser;
  const generation = currentAuthGeneration();
  const redirectUri = kakaoRedirectUri();

  const { firebaseCustomToken } = await publicPost<{ firebaseCustomToken: string }>(
    "/api/auth/kakao",
    { code, redirectUri },
    signal,
  );
  signal.throwIfAborted();
  // Firebase's custom-token SDK call cannot be aborted. Keep it off the main
  // Auth instance until both network steps succeed and the attempt is still current.
  const app = initializeApp(auth.app.options, `kakao-${crypto.randomUUID()}`);
  try {
    const temporaryAuth = initializeAuth(app, { persistence: inMemoryPersistence });
    const credential = await waitForWithSignal(signInWithCustomToken(temporaryAuth, firebaseCustomToken), signal);
    const { user } = credential;
    const token = await waitForWithSignal(user.getIdToken(), signal);
    const response = await postFirebaseLogin(token, signal);
    if (!response.ok) throw new Error("Kakao backend sign-in failed");
    const session = await response.json() as { accessToken?: string; firebaseUid?: string; createdAt?: string };
    signal.throwIfAborted();
    if (auth.currentUser !== previousUser || isAuthStale(generation)) throw new StaleAuthError();
    if (!session.accessToken || session.firebaseUid !== user.uid) throw new Error("Kakao backend session invalid");
    onCommit?.();
    await updateCurrentUser(auth, user);
    if (auth.currentUser?.uid === user.uid) {
      storeAccessToken(session.accessToken, user.uid);
      return { createdAt: session.createdAt, newCredential: isFirstUseNewCredential(credential) };
    }
  } finally {
    void deleteApp(app).catch(() => {});
  }
}

/** 같은 이메일 안내에서 "새 계정으로 시작" — 보류 가입 토큰으로 새 카카오 계정을 만들고 로그인한다. */
export async function completeKakaoNewAccount(pendingSignupToken: string) {
  const { firebaseCustomToken } = await publicPost<{ firebaseCustomToken: string }>(
    "/api/auth/kakao/new-account",
    { pendingSignupToken },
  );
  await signInWithCustomToken(auth, firebaseCustomToken);
  const user = auth.currentUser;
  if (user) return exchangeFirebaseTokenForJwt(user, false, undefined, { createNewAccount: true });
}

/** 보류 가입 버리기를 기다리는 최대 시간 — 넘으면 요청은 두고 로그인 화면으로 간다. */
export const PENDING_CANCEL_WAIT_MS = 5_000;

/** 같은 이메일 안내에서 "원래 방법으로 로그인" — 서버의 보류 가입을 버린다(실패해도 10분 뒤 만료). */
export async function cancelKakaoPendingSignup(pendingSignupToken: string): Promise<void> {
  // 버리기 실패·지연은 흐름을 막지 않는다 — 토큰은 짧게 만료되고 쓰지 않으면 계정도 생기지 않는다.
  // 응답 없이 멈춘 요청을 끝까지 기다리면 안내 창(백버튼 포함)에서 빠져나갈 수 없어 시간을 둔다.
  const request = publicPost<void>("/api/auth/kakao/pending-cancel", { pendingSignupToken }).catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waitLimit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PENDING_CANCEL_WAIT_MS);
  });
  try {
    await Promise.race([request, waitLimit]);
  } finally {
    clearTimeout(timer);
  }
}
