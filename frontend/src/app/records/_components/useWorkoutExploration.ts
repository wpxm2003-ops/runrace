import type { User } from "firebase/auth";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { currentAuthGeneration, isAuthStale, onLogoutStart } from "@/lib/accessToken";
import { fetchWorkoutExploration, WORKOUT_ROUTES_CHANGED, type WorkoutExploration } from "@/lib/api/workouts";

type Result =
  | { status: "loading" | "error" }
  | { status: "ready"; data: WorkoutExploration };

const LOADING: Result = { status: "loading" };
const TIMEOUT_MS = 20_000;
const FRESH_MS = 60_000;

export function useWorkoutExploration(user: User, open: boolean) {
  const [result, setResult] = useState<Result>(LOADING);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useRef<(() => void) | null>(null);
  const setOpen = useRef<((open: boolean) => void) | null>(null);

  useEffect(() => {
    const generation = currentAuthGeneration();
    let request: AbortController | undefined;
    let updatedAt: number | undefined;
    let active = false;
    let suspended = false;

    const load = () => {
      if (!active || suspended || isAuthStale(generation) || request) return;
      const controller = new AbortController();
      request = controller;
      setRefreshing(true);
      setResult((current) => current.status === "ready" ? current : LOADING);
      const current = () => request === controller && !isAuthStale(generation);
      const timeout = window.setTimeout(() => {
        if (!current()) return;
        controller.abort();
        request = undefined;
        updatedAt = undefined;
        setResult({ status: "error" });
        setRefreshing(false);
      }, TIMEOUT_MS);
      void fetchWorkoutExploration(user, controller.signal)
        .then((data) => {
          if (!current()) return;
          if (!data || !Array.isArray(data.workouts) || !Array.isArray(data.latestNew) || !data.visits) {
            throw new Error("invalid_exploration_response");
          }
          updatedAt = performance.now();
          setResult({ status: "ready", data });
        })
        .catch(() => {
          if (!current()) return;
          updatedAt = undefined;
          setResult({ status: "error" });
        })
        .finally(() => {
          window.clearTimeout(timeout);
          if (current()) {
            request = undefined;
            setRefreshing(false);
          }
        });
    };
    const loadIfStale = () => {
      if (updatedAt === undefined || performance.now() - updatedAt >= FRESH_MS) load();
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") loadIfStale();
    };
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== user.uid) return;
      request?.abort();
      request = undefined;
      updatedAt = undefined;
      setResult(LOADING);
      setRefreshing(false);
      load();
    };
    const suspend = () => {
      suspended = true;
      request?.abort();
      request = undefined;
      updatedAt = undefined;
      // Drop private DOM before the browser can take a back/forward cache snapshot.
      flushSync(() => {
        setResult(LOADING);
        setRefreshing(false);
      });
    };
    const onRestore = (event: PageTransitionEvent) => {
      // While this page was frozen another tab could have signed out or changed accounts.
      // Start with a fresh Firebase session before asking for any account locations.
      if (event.persisted && suspended) window.location.reload();
    };
    const onHide = () => {
      if (active || updatedAt !== undefined || request) suspend();
    };
    const onOnline = () => load();

    setOpen.current = (value) => {
      active = value;
      if (active) loadIfStale();
    };
    refresh.current = load;
    const unsubscribe = onLogoutStart(suspend);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onRestore);
    window.addEventListener(WORKOUT_ROUTES_CHANGED, onChange);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      request?.abort();
      request = undefined;
      refresh.current = null;
      setOpen.current = null;
      unsubscribe();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onRestore);
      window.removeEventListener(WORKOUT_ROUTES_CHANGED, onChange);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [user]);

  useEffect(() => {
    setOpen.current?.(open);
  }, [open, user]);

  return { result, refreshing, refresh: () => refresh.current?.() };
}
