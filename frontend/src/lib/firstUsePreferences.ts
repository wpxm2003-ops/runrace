"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getAdditionalUserInfo, type User, type UserCredential } from "firebase/auth";
import { isLoggingOut, getStoredAuthUid } from "./accessToken";
import { auth } from "./firebase";
import { localJson, sessionJson } from "./safeStorage";
import {
  clearFirstUseEvents, firstUseAvailable, flushFirstUseEvents, getFirstUseConsent,
  handoffFirstUseSignup, setFirstUseConsent, trackFirstUse, type FirstUseKind,
} from "./firstUseEvents";

const firstUseEnabled = process.env.NEXT_PUBLIC_FIRST_USE_ANALYTICS_ENABLED === "1";
const KEY = "runrace_first_use_preference:";
const WINDOW_MS = 30 * 60_000;
const guest = sessionJson<boolean>("runrace_first_use_guest_choice");
const attempt = sessionJson<number>("runrace_first_use_login_start");
const handoff = sessionJson<{ uid: string; granted: boolean; startedAt: number }>("runrace_first_use_login_handoff");
const views = sessionJson<string[]>("runrace_first_use_views");
type Choice = { granted: boolean; pending: boolean; revision: string };
const choiceStore = (uid: string) => localJson<Choice>(KEY + uid);
const listeners = new Set<() => void>();
const initial = { ready: false, allowed: false, choice: null as boolean | null, pending: false };
let snapshot = initial;
let owner: User | null = null;
let observed = false;
let currentChoice: Choice | null = null;
let volatileChoice = false;
let remote: boolean | null = null;
let serial = Promise.resolve();
let refreshQueued = false;

function publish() {
  const local = owner ? currentChoice?.granted ?? null : guest.get();
  const allowed = observed && firstUseAvailable() && local === true
    && (!owner || (!currentChoice?.pending && remote === true));
  const pending = !!owner && (!!currentChoice?.pending || handoff.get()?.uid === owner.uid);
  snapshot = { ready: observed, allowed, choice: local, pending };
  listeners.forEach((listener) => listener());
}

export function useFirstUsePreference() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, () => snapshot, () => initial);
}

function active(user: User) {
  return !isLoggingOut() && owner?.uid === user.uid && auth.currentUser?.uid === user.uid;
}

function schedule(operation: () => Promise<void>) {
  serial = serial.then(operation).catch(() => {});
}

/** A switch clears only transient events. An offline refusal belongs to its original account. */
export function observeFirstUseUser(user: User | null) {
  if (observed && owner?.uid === user?.uid) return;
  if (owner) {
    clearFirstUseEvents();
    guest.remove();
    attempt.remove();
    handoff.remove();
    clearGuestViews();
  }
  observed = true;
  owner = user;
  currentChoice = user ? choiceStore(user.uid).get() : null;
  volatileChoice = false;
  remote = null;
  publish();
  if (user) refreshFirstUse();
}

export function recordFirstUse(kind: FirstUseKind): boolean {
  if (!snapshot.allowed || isLoggingOut() || !firstUseAvailable()) return false;
  if ((auth.currentUser?.uid ?? null) !== (owner?.uid ?? null)) return false;
  if (owner && choiceStore(owner.uid).get()?.granted === false) return false;
  try {
    trackFirstUse(kind, { consent: true, user: owner });
    return true;
  } catch {
    return false;
  }
}

export function useFirstUseView(kind: "HOME_VIEW" | "ONBOARDING_VIEW" | "INDOOR_VIEW", visible = true) {
  const { allowed } = useFirstUsePreference();
  useEffect(() => {
    if (!allowed || !visible) return;
    const key = `${owner?.uid ?? "guest"}:${kind}`;
    const stored = views.get();
    const seen = Array.isArray(stored) ? stored : [];
    if (!seen.includes(key) && recordFirstUse(kind)) views.set([...seen.slice(-23), key]);
  }, [allowed, kind, visible]);
}

export function chooseFirstUse(granted: boolean) {
  if (!observed || isLoggingOut() || (granted && !firstUseAvailable())) return;
  if (!owner) {
    if (auth.currentUser) return;
    guest.set(granted);
    if (!granted) clearFirstUseEvents();
    publish();
    return;
  }
  const account = owner;
  if (!active(account)) return;
  handoff.remove();
  clearFirstUseEvents();
  const next = { granted, pending: true, revision: crypto.randomUUID() };
  volatileChoice = !choiceStore(account.uid).set(next);
  currentChoice = next;
  remote = null;
  publish();
  refreshFirstUse();
}

export function beginFirstUseLogin() {
  if (firstUseAvailable() && !auth.currentUser && guest.get() != null) attempt.set(Date.now());
}

export function cancelFirstUseLogin() {
  attempt.remove();
  clearFirstUseEvents();
  clearGuestViews();
}

function clearGuestViews() {
  const stored = views.get();
  if (Array.isArray(stored)) views.set(stored.filter((value) =>
    typeof value === "string" && !value.startsWith("guest:")));
}

export function isFirstUseNewCredential(credential: UserCredential | null): boolean {
  if (!credential || !firstUseAvailable()) return false;
  try {
    return getAdditionalUserInfo(credential)?.isNewUser === true;
  } catch {
    return false;
  }
}

/** Compare the account's server creation time to the same-tab, explicit provider attempt. */
export function completeFirstUseLogin(user: User, createdAt?: string, newCredential = false) {
  if (!firstUseAvailable() || auth.currentUser?.uid !== user.uid) return;
  const startedAt = attempt.get();
  const given = guest.get();
  const created = Date.parse(createdAt ?? "");
  attempt.remove();
  guest.remove();
  observeFirstUseUser(user);
  if (newCredential && typeof startedAt === "number" && startedAt >= Date.now() - WINDOW_MS && Number.isFinite(created)
      && created >= startedAt && typeof given === "boolean") {
    handoff.set({ uid: user.uid, granted: given, startedAt });
    publish();
  } else {
    clearFirstUseEvents();
  }
  refreshFirstUse();
}

export function refreshFirstUse() {
  if (refreshQueued || !owner || (!firstUseEnabled && !(currentChoice?.pending && !currentChoice.granted))) return;
  refreshQueued = true;
  schedule(async () => {
    refreshQueued = false;
    const account = owner;
    if (!account || !active(account) || navigator.onLine === false || getStoredAuthUid() !== account.uid) return;
    const store = choiceStore(account.uid);
    const storedChoice = () => volatileChoice ? currentChoice : store.get() ?? currentChoice;
    const latest = storedChoice();
    const transfer = handoff.get();
    if (transfer?.uid === account.uid && !latest) {
      const valid = () => active(account) && handoff.get()?.startedAt === transfer.startedAt && !store.get();
      if (transfer.startedAt < Date.now() - WINDOW_MS) {
        handoff.remove();
        clearFirstUseEvents();
      } else {
        const accepted = transfer.granted
          ? await handoffFirstUseSignup({ user: account, consent: true, startedAt: transfer.startedAt }, valid)
          : await setFirstUseConsent(account, false, transfer.startedAt);
        if (!valid()) return;
        if (accepted) {
          const next = { granted: transfer.granted, pending: false, revision: crypto.randomUUID() };
          volatileChoice = !store.set(next);
          currentChoice = next;
          remote = transfer.granted;
          handoff.remove();
        }
        publish();
        return;
      }
    }
    currentChoice = latest;
    if (latest?.pending) {
      const confirmed = await setFirstUseConsent(account, latest.granted);
      if (!active(account) || storedChoice()?.revision !== latest.revision) return;
      if (confirmed) {
        currentChoice = { ...latest, pending: false };
        volatileChoice = !store.set(currentChoice);
        remote = latest.granted;
      }
    } else if (latest?.granted && firstUseAvailable()) {
      const granted = await getFirstUseConsent(account);
      if (!active(account) || storedChoice()?.revision !== latest?.revision) return;
      remote = granted;
      if (granted === false) clearFirstUseEvents();
    }
    publish();
    if (snapshot.allowed) flushFirstUseEvents({ user: account, consent: true });
  });
}

export function firstUseStorageChanged(key: string | null) {
  if (!owner || (key !== null && key !== KEY + owner.uid)) return;
  currentChoice = choiceStore(owner.uid).get();
  volatileChoice = false;
  remote = null;
  clearFirstUseEvents();
  publish();
  refreshFirstUse();
}

export function forgetFirstUseAccount(uid: string) {
  choiceStore(uid).remove();
  if (owner?.uid !== uid) return;
  currentChoice = null;
  volatileChoice = false;
  remote = null;
  handoff.remove();
  cancelFirstUseLogin();
  publish();
}
