"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { firstWorkoutText } from "@/lib/i18n/firstWorkout";
import { nativeNavigate } from "@/lib/nativeNav";
import { localText } from "@/lib/safeStorage";
import { Modal } from "./ui/Modal";
import { FirstUseConsent } from "./FirstUseConsent";
import { dailyMissionText } from "./DailyMissionCard";
import { recordFirstUse, useFirstUseView } from "@/lib/firstUsePreferences";

const seenStore = localText("runrace_onboarded");

export function useWelcomeOnboarding() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!seenStore.get()) setOpen(true);
  }, []);

  function close() {
    seenStore.set("1");
    setOpen(false);
  }
  return { open, close };
}

export function WelcomeOnboarding({ onDismiss }: { onDismiss: () => void }) {
  const { t, locale } = useLocale();
  const first = firstWorkoutText[locale];
  const mission = dailyMissionText[locale];
  useFirstUseView("ONBOARDING_VIEW", true);

  function choose(path: string, kind: "ONBOARDING_GPS_TAP" | "ONBOARDING_INDOOR_TAP") {
    recordFirstUse(kind);
    recordFirstUse("ONBOARDING_COMPLETE");
    onDismiss();
    nativeNavigate(path);
  }

  return (
    <Modal title={mission.title} onDismiss={onDismiss}>
      <div className="break-keep [overflow-wrap:anywhere] p-5">
        <h2 className="text-xl font-bold">{mission.title}</h2>
        <p className="mt-2 text-sm text-muted">{mission.rules}</p>
        <div className="mt-4 grid gap-2">
          <button type="button" onClick={() => choose("/workout", "ONBOARDING_GPS_TAP")}
            className="min-h-11 rounded-xl bg-night px-3 py-2 text-sm font-bold text-white">{first.gps}</button>
          <button type="button" onClick={() => choose("/workout/indoor", "ONBOARDING_INDOOR_TAP")}
            className="min-h-11 rounded-xl border border-line px-3 py-2 text-sm font-semibold">{first.indoor}</button>
          <button type="button" onClick={() => { recordFirstUse("ONBOARDING_SKIP_TAP"); onDismiss(); }}
            className="min-h-11 rounded-xl px-3 py-2 text-sm font-semibold text-muted">{t.onboarding_skip}</button>
        </div>
        <FirstUseConsent compact />
      </div>
    </Modal>
  );
}
