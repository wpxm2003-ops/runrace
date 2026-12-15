"use client";

import type { User } from "firebase/auth";
import { useEffect, useState } from "react";
import { checkAdminAccess } from "@/lib/api/admin";
import { useLocale } from "@/lib/i18n";
import { detectInternalTraffic } from "@/lib/internalTraffic";
import { nativeNavigate } from "@/lib/nativeNav";

export function MyDashboardButton({ user }: { user: User }) {
  const { t } = useLocale();
  const [allowedUser, setAllowedUser] = useState<User | null>(null);

  useEffect(() => {
    let active = true;
    let pending: AbortController | undefined;
    const recheck = () => {
      if (pending) return;
      const controller = new AbortController();
      pending = controller;
      setAllowedUser(null);
      const access = checkAdminAccess(user, controller.signal).finally(() => {
        pending = undefined;
      });
      void detectInternalTraffic(user, access);
      void access.then(
        () => {
          if (active) setAllowedUser(user);
        },
        () => {},
      );
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") recheck();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) recheck();
    };
    recheck();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      active = false;
      pending?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [user]);

  if (allowedUser !== user) return null;

  return (
    <button
      type="button"
      onClick={() => nativeNavigate("/sb")}
      className="flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-control border border-line bg-panel px-3 text-sm font-bold text-ink shadow-card transition-colors hover:bg-panel-muted"
    >
      {t.my_dashboard_btn}
    </button>
  );
}
