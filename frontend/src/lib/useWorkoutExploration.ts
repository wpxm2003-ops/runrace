import type { User } from "firebase/auth";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { currentAuthGeneration, isAuthStale, onLogoutStart } from "@/lib/accessToken";
import { fetchWorkoutExploration, workoutRouteChannel, WORKOUT_ROUTES_CHANGED, type WorkoutExploration } from "@/lib/api/workouts";

type Result = { status: "loading" | "error" } | { status: "ready"; data: WorkoutExploration };
const EMPTY: Result = { status: "loading" };
const TIMEOUT_MS = 20_000;
const FRESH_MS = 60_000;

function explorationSession(user: User, workoutId: number | undefined, summary: boolean, publish: (next: Result) => void) {
  let open = false;
  let suspended = false;
  let cached: { data: WorkoutExploration; fetchedAt: number } | undefined;
  let pending: AbortController | undefined;

  function refresh(force = false) {
    const generation = currentAuthGeneration();
    if (!open || suspended || pending || isAuthStale(generation)) return;
    if (!force && cached && performance.now() - cached.fetchedAt < FRESH_MS) return;
    const request = new AbortController();
    pending = request;
    const current = () => pending === request && !isAuthStale(generation);
    if (!cached) publish(EMPTY);
    const timeout = window.setTimeout(() => {
      if (!current()) return;
      pending = undefined;
      request.abort();
      cached = undefined;
      publish({ status: "error" });
    }, TIMEOUT_MS);
    void fetchWorkoutExploration(user, request.signal, workoutId, summary).then((data) => {
      if (!current()) return;
      if (!data || !Array.isArray(data.network) || !Array.isArray(data.previous) || !Array.isArray(data.discovered)
        || !Number.isFinite(data.totalMeters) || (data.workout && workoutId != null && data.workout.id !== workoutId)) {
        throw new Error("invalid_exploration_response");
      }
      cached = { data, fetchedAt: performance.now() };
      publish({ status: "ready", data });
    }).catch(() => {
      if (!current()) return;
      cached = undefined;
      publish({ status: "error" });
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
      if (uid !== user.uid || suspended) return;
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
  window.addEventListener("online", () => session.refresh(true), options);
  window.addEventListener("pagehide", session.hide, options);
  window.addEventListener("pageshow", session.restore, options);
  window.addEventListener(WORKOUT_ROUTES_CHANGED, (event) => session.changed((event as CustomEvent).detail), options);
  workoutRouteChannel()?.addEventListener("message", (event) => session.changed(event.data), options);
  const logout = onLogoutStart(session.suspend);
  return () => { controller.abort(); logout(); };
}

export function useWorkoutExploration(user: User, open: boolean, workoutId?: number, summary = false) {
  const [state, setState] = useState<{ user: User; workoutId?: number; result: Result }>();
  const active = useRef<ReturnType<typeof explorationSession> | null>(null);
  useEffect(() => {
    const session = explorationSession(user, workoutId, summary, (result) => setState({ user, workoutId, result }));
    active.current = session;
    const unbind = bindExplorationEvents(session);
    return () => {
      active.current = null;
      session.dispose();
      unbind();
    };
  }, [user, workoutId, summary]);
  useEffect(() => { active.current?.setOpen(open); }, [open, user, workoutId, summary]);
  const result = state?.user === user && state.workoutId === workoutId ? state.result : EMPTY;
  return { result, refresh: () => active.current?.refresh(true) };
}
