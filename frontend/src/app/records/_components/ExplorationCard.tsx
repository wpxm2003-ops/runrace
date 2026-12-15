"use client";

import type { User } from "firebase/auth";
import { useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { explorationCopy } from "@/lib/i18n/explorationCopy";
import { nativeNavigate } from "@/lib/nativeNav";
import { useWorkoutExploration } from "@/lib/useWorkoutExploration";

export function ExplorationCard({ user }: { user: User }) {
  const { locale } = useLocale();
  const copy = explorationCopy[locale];
  const [open, setOpen] = useState(false);
  const { result, refresh } = useWorkoutExploration(user, open, undefined, true);
  const latestId = result.status === "ready" ? result.data.workout?.id : null;
  useEffect(() => {
    if (open && latestId) nativeNavigate(`/workouts/${latestId}?exploration=1`);
  }, [open, latestId]);

  return (
    <section className="mt-4 min-w-0 rounded-2xl border border-[#e6e8ef] bg-white px-4 py-3 text-[#1a203b]" data-testid="exploration-card">
      <h2 className="text-[17px] font-extrabold">{copy.title}</h2>
      <button type="button" className="min-h-11 text-start text-sm font-semibold text-[#414e7d] underline underline-offset-4"
        onClick={() => open ? refresh() : setOpen(true)}>{copy.latest}</button>
      {open && result.status === "loading" && <p role="status" className="text-sm">{copy.loading}</p>}
      {open && result.status === "error" && <p role="alert" className="text-sm">{copy.error}</p>}
      {open && result.status === "ready" && !latestId && <p className="text-sm">{copy.empty}</p>}
    </section>
  );
}
