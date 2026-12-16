"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { firstWorkoutText } from "@/lib/i18n/firstWorkout";
import { nativeNavigate } from "@/lib/nativeNav";
import { localText } from "@/lib/safeStorage";
import { Modal } from "./ui/Modal";

const seenStore = localText("runrace_onboarded");

export function WelcomeOnboarding() {
  const { t, locale } = useLocale();
  const first = firstWorkoutText[locale];
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!seenStore.get()) setOpen(true);
  }, []);

  function close() {
    seenStore.set("1");
    setOpen(false);
  }

  function choose(path: string) {
    close();
    nativeNavigate(path);
  }

  if (!open) return null;
  return (
    <Modal title={t.onboarding_step1_title} onDismiss={close}>
      <div className="p-5">
        <h2 className="text-xl font-bold">{t.onboarding_step1_title}</h2>
        <p className="mt-2 text-sm text-muted">{first.rule}</p>
        <div className="mt-4 grid gap-2">
          <button type="button" onClick={() => choose("/workout")}
            className="min-h-11 rounded-xl bg-night px-3 py-2 text-sm font-bold text-white">{first.gps}</button>
          <button type="button" onClick={() => choose("/workout/indoor")}
            className="min-h-11 rounded-xl border border-line px-3 py-2 text-sm font-semibold">{first.indoor}</button>
          <button type="button" onClick={close}
            className="min-h-11 rounded-xl px-3 py-2 text-sm font-semibold text-muted">{t.onboarding_skip}</button>
        </div>
      </div>
    </Modal>
  );
}
