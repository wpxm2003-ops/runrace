import type { User } from "firebase/auth";
import { getAccessToken, getStoredAuthUid } from "./accessToken";
import { internalTrafficState } from "./analytics";
import { apiUrl, authGuard } from "./api/client";
import { sessionJson } from "./safeStorage";

export const firstUseKinds = [
  "HOME_VIEW", "ONBOARDING_VIEW", "ONBOARDING_COMPLETE", "INDOOR_VIEW",
  "LOCATION_GRANTED", "LOCATION_DENIED", "LOCATION_UNAVAILABLE",
  "GPS_FIX_READY", "GPS_FIX_TIMEOUT", "GPS_FIX_UNAVAILABLE", "RESERVATION_SAVED", "ZERO_RETRY_STARTED",
  "HOME_GPS_TAP", "HOME_INDOOR_TAP", "HOME_RACE_TAP",
  "ONBOARDING_NEXT_TAP", "ONBOARDING_SKIP_TAP", "ONBOARDING_GPS_TAP", "ONBOARDING_INDOOR_TAP",
  "ONBOARDING_RACE_TAP", "LOGIN_GOOGLE_TAP", "LOGIN_KAKAO_TAP", "LOGIN_RETRY_TAP",
  "INDOOR_SAVE_TAP",
  "MISSION_START_TAP",
  "GPS_START_TAP", "LOCATION_RETRY_TAP", "LOCATION_SETTINGS_TAP", "INDOOR_FALLBACK_TAP",
  "ZERO_KEEP_TAP", "ZERO_DISCARD_TAP", "ZERO_SAVE_TAP", "ZERO_RETRY_TAP", "ZERO_INDOOR_TAP",
  "SHORT_KEEP_TAP", "SHORT_DISCARD_TAP", "SHORT_SAVE_TAP", "SHORT_RETRY_TAP", "SHORT_INDOOR_TAP",
  "RESERVATION_OPEN_TAP", "RESERVATION_SAVE_TAP", "RACE_JOIN_TAP",
] as const;

export type FirstUseKind = (typeof firstUseKinds)[number];
export type FirstUseContext = {
  /** Only true after the approved optional analytics choice. Unknown and denied both disable recording. */
  consent: boolean | null | undefined;
  user?: User | null;
  internal?: boolean;
};

type Event = { id: string; kind: FirstUseKind; at: number };
type Queue = { user: User; events: Event[]; request?: AbortController };
const allowed = new Set<string>(firstUseKinds);
const preSignup = sessionJson<unknown>("runrace_first_use_pre_signup_v1");
const consentPath = "/api/activity/first-use/consent";
const eventPath = "/api/activity/first-use/events";
const PRE_SIGNUP_SECONDS = 30 * 60;
const AUTH_SECONDS = 24 * 60 * 60;
const BATCH_SIZE = 16;
const MAX_PENDING = 48;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let queue: Queue | undefined;

async function requestFirstUse(path: string, user: User, signal: AbortSignal, method = "GET", body?: unknown) {
  // Telemetry reuses the authenticated RunRace session and never initiates a token exchange.
  const checkAuth = authGuard(user);
  const token = getAccessToken();
  if (!token || getStoredAuthUid() !== user.uid) throw new Error("first_use_session_unavailable");
  const response = await fetch(apiUrl(path), {
    method, cache: "no-store", referrerPolicy: "no-referrer", signal,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  checkAuth();
  if (!response.ok) throw new Error("first_use_request_failed");
  return response;
}

export function firstUseAvailable() {
  if (typeof window === "undefined" || process.env.NEXT_PUBLIC_FIRST_USE_ANALYTICS_ENABLED !== "1") return false;
  const browser = navigator as Navigator & { globalPrivacyControl?: boolean };
  return internalTrafficState() !== "internal"
    && !browser.globalPrivacyControl && browser.doNotTrack !== "1";
}

function allowedToCollect(context: FirstUseContext) {
  return context.consent === true && !context.internal && firstUseAvailable();
}

function canPrecedeSignup(kind: FirstUseKind) {
  return kind.startsWith("HOME_") || kind.startsWith("ONBOARDING_") || kind.startsWith("LOGIN_") || kind === "RACE_JOIN_TAP";
}

function readPreSignup(now: number): Event[] {
  const raw = preSignup.get();
  if (!Array.isArray(raw)) return [];
  return raw.slice(-BATCH_SIZE).flatMap((row: Partial<Event> | null) => {
    if (!row || typeof row.kind !== "string" || !allowed.has(row.kind) || !canPrecedeSignup(row.kind)
        || typeof row.id !== "string" || !UUID_V4.test(row.id)
        || typeof row.at !== "number" || !Number.isInteger(row.at) || row.at % 5 !== 0
        || row.at < now - PRE_SIGNUP_SECONDS || row.at > now) return [];
    return [{ kind: row.kind, id: row.id, at: row.at }];
  });
}

/** Clear pending optional measurements on sign-out, rejected signup, or withdrawal of consent. */
export function clearFirstUseEvents(): void {
  queue?.request?.abort();
  queue = undefined;
  preSignup.remove();
}

function pending(user: User): Queue {
  if (queue?.user.uid !== user.uid) {
    queue?.request?.abort();
    queue = { user, events: [] };
  }
  return queue;
}

/** Synchronous best-effort recording. Call at an actual click, visible surface, or measured outcome. */
export function trackFirstUse(kind: FirstUseKind, context: FirstUseContext): void {
  if (!allowedToCollect(context)) {
    clearFirstUseEvents();
    return;
  }
  if (!allowed.has(kind)) return;
  if (!context.user && !canPrecedeSignup(kind)) return;
  if (typeof globalThis.crypto?.randomUUID !== "function") return;
  const event: Event = { id: crypto.randomUUID(), kind, at: Math.floor(Date.now() / 5_000) * 5 };
  if (!context.user) {
    preSignup.set([...readPreSignup(event.at), event].slice(-BATCH_SIZE));
    return;
  }
  const current = pending(context.user);
  if (current.events.length < MAX_PENDING) current.events.push(event);
  flushFirstUseEvents({ ...context, user: context.user });
}

/** Call on reconnect or foreground with current consent. Adopt only after a confirmed new signup. */
export function flushFirstUseEvents(context: FirstUseContext & { user: User }): void {
  if (!allowedToCollect(context)) {
    clearFirstUseEvents();
    return;
  }
  const current = pending(context.user);
  const now = Math.floor(Date.now() / 1000);
  current.events = current.events.filter(event => event.at >= now - AUTH_SECONDS);
  if (current.request || !current.events.length || navigator.onLine === false) return;
  const request = new AbortController();
  current.request = request;
  const timer = setTimeout(() => request.abort(), 4_000);
  const events = current.events.slice(0, BATCH_SIZE);
  let sent = false;
  void requestFirstUse(eventPath, context.user, request.signal, "POST", { events }).then(() => {
    if (queue !== current) return;
    const sentIds = new Set(events.map(event => event.id));
    current.events = current.events.filter(event => !sentIds.has(event.id));
    sent = true;
  }).catch(() => {
    // Keep the same event IDs on retries. A failed analytics request never changes app behavior.
  }).finally(() => {
    clearTimeout(timer);
    current.request = undefined;
    if (sent && queue === current && current.events.length) flushFirstUseEvents(context);
  });
}

export async function getFirstUseConsent(user: User): Promise<boolean | null> {
  if (!allowedToCollect({ consent: true })) return null;
  try {
    const response = await requestFirstUse(consentPath, user, AbortSignal.timeout(4_000));
    const result: { granted?: unknown } = await response.json();
    return typeof result.granted === "boolean" ? result.granted : null;
  } catch {
    return null;
  }
}

/** Use only for an explicit authenticated preference change. */
export async function setFirstUseConsent(user: User, granted: boolean, startedAt?: number): Promise<boolean> {
  if (!granted) clearFirstUseEvents();
  else if (!allowedToCollect({ consent: true })) return false;
  try {
    await requestFirstUse(consentPath, user, AbortSignal.timeout(4_000), "PUT",
      { granted, ...(startedAt ? { onboarding: true, startedAt } : {}) });
    return true;
  } catch {
    return false;
  }
}

/** Call after the signup flow has an authenticated RunRace session and the same-tab optional consent is still true. */
export async function handoffFirstUseSignup(
  context: FirstUseContext & { user: User; startedAt: number },
  current = () => true,
): Promise<boolean> {
  if (!allowedToCollect(context)) {
    clearFirstUseEvents();
    return false;
  }
  try {
    await requestFirstUse(consentPath, context.user, AbortSignal.timeout(4_000), "PUT",
      { granted: true, onboarding: true, startedAt: context.startedAt });
    if (!current()) return false;
    const active = pending(context.user);
    active.events = [...readPreSignup(Math.floor(Date.now() / 1000)), ...active.events].slice(0, MAX_PENDING);
    preSignup.remove();
    flushFirstUseEvents(context);
    return true;
  } catch {
    return false;
  }
}
