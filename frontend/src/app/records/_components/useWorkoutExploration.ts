import type { User } from "firebase/auth";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { currentAuthGeneration, isAuthStale, onLogoutStart } from "@/lib/accessToken";
import { fetchWorkoutExploration, workoutRouteChannel, WORKOUT_ROUTES_CHANGED, type WorkoutExploration } from "@/lib/api/workouts";

type Result = { status: "loading" | "error" } | { status: "ready"; data: WorkoutExploration };
type Snapshot = { result: Result; refreshing: boolean };
const EMPTY: Snapshot = { result: { status: "loading" }, refreshing: false };
const TIMEOUT_MS = 20_000;
const FRESH_MS = 60_000;

function explorationSession(user: User, publish: (next: Snapshot) => void) {
  const generation = currentAuthGeneration();
  let open = false;
  let suspended = false;
  let cached: { data: WorkoutExploration; fetchedAt: number } | undefined;
  let pending: AbortController | undefined;

  function refresh(force = false) {
    if (!open || suspended || pending || isAuthStale(generation)) return;
    if (!force && cached && performance.now() - cached.fetchedAt < FRESH_MS) return;
    const request = new AbortController();
    pending = request;
    const current = () => pending === request && !isAuthStale(generation);
    publish({ result: cached ? { status: "ready", data: cached.data } : EMPTY.result, refreshing: true });
    const timeout = window.setTimeout(() => {
      if (!current()) return;
      pending = undefined;
      request.abort();
      cached = undefined;
      publish({ result: { status: "error" }, refreshing: false });
    }, TIMEOUT_MS);
    void fetchWorkoutExploration(user, request.signal).then((data) => {
      if (!current()) return;
      if (!data || !Array.isArray(data.workouts) || !Array.isArray(data.latestNew) || !data.visits) {
        throw new Error("invalid_exploration_response");
      }
      cached = { data, fetchedAt: performance.now() };
      publish({ result: { status: "ready", data }, refreshing: false });
    }).catch(() => {
      if (!current()) return;
      cached = undefined;
      publish({ result: { status: "error" }, refreshing: false });
    }).finally(() => {
      window.clearTimeout(timeout);
      if (current()) pending = undefined;
    });
  }

  function discard() {
    pending?.abort();
    pending = undefined;
    cached = undefined;
  }

  function suspend() {
    if (suspended) return;
    suspended = true;
    discard();
    // Remove private DOM before a back/forward snapshot can retain it.
    flushSync(() => publish(EMPTY));
  }

  return {
    refresh,
    setOpen(value: boolean) { open = value; refresh(); },
    changed(uid: unknown) {
      if (uid !== user.uid || suspended || isAuthStale(generation)) return;
      discard();
      publish(EMPTY);
      refresh();
    },
    suspend,
    hide() { if (open || cached || pending) suspend(); },
    restore(event: PageTransitionEvent) { if (event.persisted && suspended) window.location.reload(); },
    dispose: discard,
  };
}

function bindExplorationEvents(session: ReturnType<typeof explorationSession>) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const onFocus = () => { if (document.visibilityState === "visible") session.refresh(); };
  window.addEventListener("focus", onFocus, options);
  document.addEventListener("visibilitychange", onFocus, options);
  window.addEventListener("online", () => session.refresh(), options);
  window.addEventListener("pagehide", session.hide, options);
  window.addEventListener("pageshow", session.restore, options);
  window.addEventListener(WORKOUT_ROUTES_CHANGED, (event) => session.changed((event as CustomEvent).detail), options);
  workoutRouteChannel()?.addEventListener("message", (event) => session.changed(event.data), options);
  const logout = onLogoutStart(session.suspend);
  return () => { controller.abort(); logout(); };
}

export function useWorkoutExploration(user: User, open: boolean) {
  const [snapshot, setSnapshot] = useState(EMPTY);
  const active = useRef<ReturnType<typeof explorationSession> | null>(null);
  useEffect(() => {
    const session = explorationSession(user, setSnapshot);
    active.current = session;
    const unbind = bindExplorationEvents(session);
    return () => {
      active.current = null;
      session.dispose();
      unbind();
    };
  }, [user]);
  useEffect(() => { active.current?.setOpen(open); }, [open, user]);
  return { ...snapshot, refresh: () => active.current?.refresh(true) };
}
