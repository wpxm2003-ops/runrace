"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import {
  cancelRunPlan, restartRunChallenge, saveRunPlan, usePersonalRunning,
  type PersonalRunning, type RunBadge,
} from "@/lib/api/personalRunning";
import { apiErrorCode } from "@/lib/api/apiError";
import { ymd } from "@/lib/format";
import { useLocale } from "@/lib/i18n";
import { recordFirstUse } from "@/lib/firstUsePreferences";
import { DailyMissionCard } from "./DailyMissionCard";
import { runBadgeKeys, runningText } from "@/lib/i18n/personalRunning";
import { firstWorkoutText } from "@/lib/i18n/firstWorkout";
import { nativeNavigate } from "@/lib/nativeNav";
import { useNotificationPermission } from "@/lib/useNotificationPermission";
import { useUnit } from "@/lib/UnitContext";
import { formatDistance, formatGoalDistance } from "@/lib/units";

const primary = "min-h-11 rounded-xl bg-night px-3 py-2 text-sm font-bold text-white";
const secondary = "min-h-11 rounded-xl border border-line bg-white px-3 py-2 text-sm font-semibold text-ink";
const control = "block min-h-11 w-full min-w-0 rounded-xl border border-line bg-white px-3 text-sm";

function dateKey(date: Date) {
  return ymd(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function timeKey(date: Date) {
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
}

export function displayRunDate(locale: string, key: string) {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${key}T12:00:00Z`));
}

export function RunBadgeLabel({ badge }: { badge: RunBadge }) {
  const { locale } = useLocale();
  const { unit } = useUnit();
  const label = runningText[locale][runBadgeKeys[badge]];
  return badge === "TEN_KILOMETERS" ? <>{label} · {formatGoalDistance(10, unit)}</> : <>{label}</>;
}

function PlanForm({ data, save, dismiss, tomorrow, busy }: {
  data: PersonalRunning;
  save: (body: Parameters<typeof saveRunPlan>[1]) => Promise<void>;
  dismiss: () => void;
  tomorrow: boolean;
  busy: boolean;
}) {
  const { locale } = useLocale();
  const s = runningText[locale];
  const { permission, refresh } = useNotificationPermission();
  const webPermission = () => typeof Notification !== "undefined" && Notification.permission === "granted";
  const canNotify = data.pushAvailable && (permission === "granted" || (permission === "unsupported" && webPermission()));
  const now = new Date();
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  const existing = !tomorrow && data.plan?.status === "PLANNED" ? new Date(data.plan.scheduledAt) : null;
  const existingFuture = existing && existing > now ? existing : null;
  const [date, setDate] = useState(dateKey(existingFuture ?? next));
  const [time, setTime] = useState(existingFuture ? timeKey(existingFuture) : "18:00");
  const [reminder, setReminder] = useState(() => Boolean(existingFuture && data.plan?.reminderRequested));
  const [valid, setValid] = useState(true);
  const [previousRevision] = useState(data.planRevision);
  const request = useRef<{ signature: string; id: string } | null>(null);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    recordFirstUse("RESERVATION_SAVE_TAP");
    const local = new Date(`${date}T${time}:00`);
    if (!Number.isFinite(local.getTime()) || dateKey(local) !== date || timeKey(local) !== time || local <= new Date()) {
      setValid(false);
      return;
    }
    setValid(true);
    const currentPermission = reminder && canNotify ? await refresh() : null;
    const reminderRequested = currentPermission === "granted" || (currentPermission === "unsupported" && webPermission());
    const minutes = -local.getTimezoneOffset();
    const offset = `${minutes < 0 ? "-" : "+"}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, "0")}:${String(Math.abs(minutes) % 60).padStart(2, "0")}`;
    const signature = `${date} ${time} ${offset} ${reminderRequested}`;
    if (signature !== request.current?.signature) request.current = { signature, id: crypto.randomUUID() };
    await save({
      revision: request.current.id, previousRevision,
      date, time, timeZone, offset, reminderRequested,
    });
  }

  return (
    <form className="mt-3 grid gap-3" onSubmit={(e) => void submit(e)}>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="min-w-0 text-xs font-semibold">{s.date}
          <input className={control} type="date" required min={dateKey(now)} max="9999-12-31" value={date}
            onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="min-w-0 text-xs font-semibold">{s.time}
          <input className={control} type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <p className="break-words text-xs text-muted">{timeZone}</p>
      {canNotify ? (
        <label className="flex min-h-11 items-center gap-2 text-xs">
          <input type="checkbox" checked={reminder} onChange={(e) => setReminder(e.target.checked)} />
          {s.notify}
        </label>
      ) : <p className="text-xs text-muted">{s.noPush}</p>}
      {!valid ? <p role="alert" className="text-xs text-red-700">{s.timeError}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button className={primary} type="submit" disabled={busy}>{s.save}</button>
        <button className={secondary} type="button" onClick={dismiss} disabled={busy}>{s.close}</button>
      </div>
    </form>
  );
}

export function PersonalRunCard({ user, completion = false, earned = [], home = false, showRule = true }: {
  user: User;
  completion?: boolean;
  earned?: RunBadge[];
  home?: boolean;
  showRule?: boolean;
}) {
  const { locale } = useLocale();
  const { unit } = useUnit();
  const s = runningText[locale];
  const { data, error, mutate } = usePersonalRunning(user, home ? "HOME" : undefined);
  const [form, setForm] = useState<"tomorrow" | "choose" | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  function openForm(value: "tomorrow" | "choose") {
    recordFirstUse("RESERVATION_OPEN_TAP");
    setForm(value);
  }
  useEffect(() => {
    if (completion) void mutate();
  }, [completion, mutate]);
  const nextDayAt = data?.dailyMission?.nextDayAt;
  useEffect(() => {
    if (!nextDayAt || (!home && !completion)) return;
    const remaining = Date.parse(nextDayAt) - Date.now();
    if (remaining <= 0 || !Number.isFinite(remaining)) return;
    const timer = setTimeout(() => { void mutate(); }, remaining + 1000);
    return () => clearTimeout(timer);
  }, [completion, home, mutate, nextDayAt]);

  async function act(operation: () => Promise<PersonalRunning>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProblem("");
    try {
      const result = await operation();
      await mutate((previous) => ({ ...result, weeklyGoal: previous?.weeklyGoal }), { revalidate: false });
      setForm(null);
    } catch (e) {
      const code = apiErrorCode(e);
      if (code === "run_plan_changed") {
        await mutate().catch(() => undefined);
        setForm(null);
      }
      setProblem(code === "run_plan_changed" ? s.conflict
        : code === "invalid_run_plan_time" ? s.timeError : s.error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!data) return error ? <p role="status" className="text-sm text-muted">{s.unavailable}</p> : null;
  const { challenge, plan } = data;
  const challengeCopy = challenge.phase === "FIRST_RUN" ? (showRule ? firstWorkoutText[locale].rule : null)
    : challenge.phase === "EXPIRED" ? s.expired : challenge.phase === "COMPLETE" ? s.done
    : `${s.deadline} ${displayRunDate(locale, challenge.deadline!)}`;
  const nextBadge: RunBadge = data.runs < 3 ? "THREE_RUNS"
    : data.distanceM < 10_000 ? "TEN_KILOMETERS" : "TWO_GOAL_WEEKS";
  const activePlan = plan?.status === "PLANNED";
  const runHref = data.ghostId ? "/workout?ghost=recommend" : "/workout";
  const nextProgress = nextBadge === "THREE_RUNS" ? `${data.runs}/3`
    : nextBadge === "TEN_KILOMETERS" ? `${formatDistance(data.distanceM, unit)} / ${formatGoalDistance(10, unit)}` : null;
  const challengeComplete = challenge.phase === "COMPLETE";

  return (
    <section aria-label={s.challenge} data-testid="personal-run-card"
      className={home ? "min-w-0 border-t border-line px-1 pt-1 pb-1 text-left"
        : "min-w-0 rounded-card border border-line bg-panel p-4 text-left shadow-card"}>
      {data.dailyMission && completion && <DailyMissionCard mission={data.dailyMission} />}
      {home && challengeComplete ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-ink">
            <span className="ml-1">{s.challenge}</span>
            <span className="ml-2 text-xs font-medium text-emerald-800">{s.done} · 2/2</span>
          </summary>
          <p className="pb-1 text-xs text-muted">{s.challengeBasis}</p>
        </details>
      ) : (
        <>
          <div className={`flex items-baseline justify-between gap-2 ${home ? "pt-1.5" : ""}`}>
            {home ? <h3 className="text-sm font-semibold text-ink">{s.challenge}</h3>
              : <h2 className="min-w-0 text-base font-black text-ink">{s.challenge}</h2>}
            <strong className={home ? "shrink-0 text-xs text-muted"
              : "shrink-0 rounded-lg bg-emerald-50 px-2 py-1 text-sm text-emerald-800"}>{challenge.progress}/2</strong>
          </div>
          {home ? (
            <>
              <p className="mt-1 text-xs text-muted">{s.challengeBasis}</p>
              <p className="mt-1 text-xs text-muted">{challenge.phase === "FIRST_RUN" ? s.first : challengeCopy}</p>
            </>
          ) : (
            <>
              {challengeCopy && <p className="mt-1 text-sm text-muted">{challengeCopy}</p>}
              {showRule && challenge.phase !== "FIRST_RUN" && completion && (
                <p className="mt-1 text-xs text-muted">{firstWorkoutText[locale].rule}</p>
              )}
            </>
          )}
        </>
      )}
      {earned.length ? (
        <div className="mt-2 grid gap-1 text-sm font-bold text-emerald-800" role="status" data-testid="earned-run-badges">
          {earned.map((badge) => <span key={badge}>{s.newBadge} · <RunBadgeLabel badge={badge} /></span>)}
        </div>
      ) : null}
      {challengeComplete && !data.badges.includes(nextBadge) ? (
        <p className={home ? "text-xs text-muted" : "mt-2 text-sm text-ink"}>{s.next} · <RunBadgeLabel badge={nextBadge} /> {nextProgress}</p>
      ) : null}
      {plan ? (
        <div role="status" className="mt-3 break-words rounded-xl bg-zinc-50 p-3 text-sm">
          <strong>{plan.status === "COMPLETE" ? s.planDone : plan.status === "PAST" ? s.planPast : s.plan}</strong>
          <p>{displayRunDate(locale, plan.date)} · {plan.time.slice(0, 5)} · {plan.timeZone}</p>
          {activePlan ? <p className="text-xs text-muted">{plan.reminderRequested && data.pushAvailable ? s.enabled : s.noReminder}</p> : null}
        </div>
      ) : null}
      {form ? <PlanForm key={form} data={data} busy={busy} tomorrow={form === "tomorrow"} dismiss={() => setForm(null)}
        save={(body) => act(async () => {
          const result = await saveRunPlan(user, body);
          recordFirstUse("RESERVATION_SAVED");
          return result;
        })} /> : (
        <div className="mt-3 flex flex-wrap gap-2">
          {challenge.phase === "EXPIRED" ? (
            <button type="button" className={home ? secondary : primary} disabled={busy} onClick={() => void act(() => restartRunChallenge(user))}>{s.restart}</button>
          ) : !completion && (!home || data.ghostId) ? (
            <button type="button" className={home ? secondary : primary} onClick={() => nativeNavigate(runHref)}>
              {data.ghostId ? s.ghost : s.start}
            </button>
          ) : null}
          {completion && !activePlan ? <button className={primary} type="button" onClick={() => openForm("tomorrow")}>{s.tomorrow}</button> : null}
          <button className={secondary} type="button" onClick={() => openForm("choose")}>{activePlan ? s.change : s.choose}</button>
          {activePlan ? (
            <button className={secondary} type="button" disabled={busy}
              onClick={() => void act(() => cancelRunPlan(user, plan.revision))}>{s.cancel}</button>
          ) : null}
        </div>
      )}
      {problem ? <p role="alert" className="mt-2 text-sm text-red-700">{problem}</p> : null}
    </section>
  );
}
