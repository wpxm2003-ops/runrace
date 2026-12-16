"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { firstWorkoutText } from "@/lib/i18n/firstWorkout";
import { nativeNavigate } from "@/lib/nativeNav";
import { localText } from "@/lib/safeStorage";
import { Modal } from "./ui/Modal";
import { FirstUseConsent } from "./FirstUseConsent";
import { recordFirstUse, useFirstUseView } from "@/lib/firstUsePreferences";

const seenStore = localText("runrace_onboarded");

export function WelcomeOnboarding() {
  const { t, locale } = useLocale();
  const first = firstWorkoutText[locale];
  const [open, setOpen] = useState(false);
  useFirstUseView("ONBOARDING_VIEW", open);

  useEffect(() => {
    if (!seenStore.get()) setOpen(true);
  }, []);

  function close() {
    seenStore.set("1");
    setOpen(false);
  }

  function choose(path: string, kind: "ONBOARDING_GPS_TAP" | "ONBOARDING_INDOOR_TAP") {
    recordFirstUse(kind);
    recordFirstUse("ONBOARDING_COMPLETE");
    close();
    nativeNavigate(path);
  }

  if (!open) return null;
  return (
    <Modal title={t.onboarding_step1_title} onDismiss={close}>
      <div className="break-keep [overflow-wrap:anywhere] p-5">
        <h2 className="text-xl font-bold">{t.onboarding_step1_title}</h2>
        <p className="mt-2 text-sm text-muted">{first.rule}</p>
        <div className="mt-4 grid gap-2">
          <button type="button" onClick={() => choose("/workout", "ONBOARDING_GPS_TAP")}
            className="min-h-11 rounded-xl bg-night px-3 py-2 text-sm font-bold text-white">{first.gps}</button>
          <button type="button" onClick={() => choose("/workout/indoor", "ONBOARDING_INDOOR_TAP")}
            className="min-h-11 rounded-xl border border-line px-3 py-2 text-sm font-semibold">{first.indoor}</button>
          <button type="button" onClick={() => { recordFirstUse("ONBOARDING_SKIP_TAP"); close(); }}
            className="min-h-11 rounded-xl px-3 py-2 text-sm font-semibold text-muted">{t.onboarding_skip}</button>
        </div>
        <FirstUseConsent compact />
      </div>
    </Modal>
  );
}
