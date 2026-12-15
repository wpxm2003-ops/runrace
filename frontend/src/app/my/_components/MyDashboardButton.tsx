"use client";

import type { User } from "firebase/auth";
import { useEffect, useState } from "react";
import { checkAdminAccess } from "@/lib/api/admin";
import { useLocale } from "@/lib/i18n";
import { nativeNavigate } from "@/lib/nativeNav";

export function MyDashboardButton({ user }: { user: User }) {
  const { t } = useLocale();
  const [allowedUser, setAllowedUser] = useState<User | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void checkAdminAccess(user, controller.signal).then(
      () => {
        if (!controller.signal.aborted) setAllowedUser(user);
      },
      () => {
        if (!controller.signal.aborted) setAllowedUser(null);
      },
    );
    return () => controller.abort();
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
