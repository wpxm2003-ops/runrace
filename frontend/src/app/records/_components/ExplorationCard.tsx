"use client";

import type { User } from "firebase/auth";
import { memo, useMemo, useRef, useState } from "react";
import { SelectSheet } from "@/app/_components/ui/SelectSheet";
import type { WorkoutExploration } from "@/lib/api/workouts";
import { useLocale } from "@/lib/i18n";
import { workoutInsightsCopy } from "@/lib/i18n/workoutInsightsCopy";
import { useWorkoutExploration } from "@/lib/useWorkoutExploration";

const COLORS = { latestNew: "#047857", visited: "#475569" };
const COLS = 18;
const ROWS = 12;
const SIZE = 18;
const WORKOUTS_PER_GROUP = 100;

function coords(cell: string) {
  return cell.split(":").map(Number);
}

const wrapColumn = (col: number) => ((col + 540_000) % 360_000) - 180_000;

function workoutDateRange(workouts: WorkoutExploration["workouts"]) {
  let first = workouts[0].startedAtLocal.slice(0, 10);
  let last = first;
  for (const { startedAtLocal } of workouts) {
    const day = startedAtLocal.slice(0, 10);
    if (day < first) first = day;
    if (day > last) last = day;
  }
  return [new Date(first + "T00:00:00Z"), new Date(last + "T00:00:00Z")] as const;
}

const ExplorationMap = memo(function ExplorationMap({ data }: { data: WorkoutExploration }) {
  const { locale } = useLocale();
  const copy = workoutInsightsCopy[locale];
  const { visits, workouts } = data;
  const latestNew = useMemo(() => new Set(data.latestNew), [data]);
  const visited = useMemo(() => Object.keys(visits), [visits]);
  const period = useMemo(() => workoutDateRange(workouts), [workouts]);
  const [focus, setFocus] = useState<number | null>(null);
  const [view, setView] = useState<{ anchor: string; row: number; col: number }>();
  const [jump, setJump] = useState(-1);
  const [picker, setPicker] = useState<"range" | "workout" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const currentIndex = Math.max(0, workouts.findIndex(({ id }) => id === focus));
  const current = workouts[currentIndex];
  const isLatest = currentIndex === 0;
  const latest = workouts[0];
  const activeGroup = Math.floor(currentIndex / WORKOUTS_PER_GROUP);
  const center = isLatest ? data.latestNew[Math.floor(latestNew.size / 2)] ?? current.center : current.center;
  const anchor = `${current.id}:${center}`;
  const moved = view?.anchor === anchor;
  const [row, col] = moved ? [view.row, view.col] : coords(center);
  const dayFormat = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }), [locale]);
  const dateTimeFormat = useMemo(() => new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  }), [locale]);
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const groups = useMemo(() => Array.from({ length: Math.ceil(workouts.length / WORKOUTS_PER_GROUP) }, (_, index) => {
    const start = index * WORKOUTS_PER_GROUP;
    return workouts.slice(start, start + WORKOUTS_PER_GROUP);
  }), [workouts]);
  const ranges = useMemo(() => groups.map((group, index) => ({
    value: String(index), label: dayFormat.formatRange(...workoutDateRange(group)),
  })), [groups, dayFormat]);
  const choices = useMemo(() => groups[activeGroup].map(({ id, startedAtLocal }) => ({
    value: String(id), label: dateTimeFormat.format(new Date(startedAtLocal + "Z")),
  })), [groups, activeGroup, dateTimeFormat]);
  const currentDate = choices[currentIndex % WORKOUTS_PER_GROUP].label;
  const latestDate = dateTimeFormat.format(new Date(latest.startedAtLocal + "Z"));
  const pickerButtonClass = "flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-start text-sm text-zinc-900";
  function openPicker(kind: "range" | "workout", button: HTMLButtonElement) {
    trigger.current = button;
    setPicker(kind);
  }
  function closePicker() {
    setPicker(null);
    trigger.current?.focus();
  }
  const startRow = row + Math.floor(ROWS / 2);
  const startCol = col - Math.floor(COLS / 2);
  const cells: { key: string; x: number; y: number; count: number; isNew: boolean }[] = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const key = `${startRow - y}:${wrapColumn(startCol + x)}`;
      const count = visits[key];
      if (!count) continue;
      cells.push({ key, x, y, count, isNew: isLatest && latestNew.has(key) });
    }
  }
  return (
    <>
      <div className="rounded-xl bg-emerald-50 p-3.5 text-emerald-950">
        <p className="font-semibold text-emerald-900">{copy.latestWorkout} <span aria-hidden="true">·</span> <time dateTime={latest.startedAtLocal}>{latestDate}</time></p>
        <h3 className="mt-1 text-lg leading-snug font-extrabold" data-testid="exploration-result">
          {copy.latestResult(number.format(latestNew.size))}
        </h3>
        {latestNew.size === 0 && <p className="mt-1">{copy.zeroNew}</p>}
      </div>
      <div className="grid gap-0.5 border-s-2 border-emerald-600 ps-3 text-zinc-800">
        <p className="font-semibold text-emerald-900">{copy.nextRun}</p>
        <p className="text-sm">{visited.length ? copy.nextGoal : copy.firstGoal}</p>
      </div>
      <div className="grid gap-1" aria-live="polite" role="status">
        <h3 className="text-sm font-bold text-zinc-900">{copy.mapFocus}</h3>
        <p id="exploration-focus-description" data-testid="exploration-focus">
          {isLatest ? copy.latestWorkout : copy.earlierWorkout} <span aria-hidden="true">·</span> <time dateTime={current.startedAtLocal}>{currentDate}</time>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <a href={`/workouts/${current.id}?exploration=1`}
          className="inline-flex min-h-11 items-center rounded-lg bg-emerald-800 px-3 text-sm font-semibold text-white">
          {copy.workoutDetails}
        </a>
        {!isLatest && (
          <button type="button" className="min-h-11 text-start text-sm font-semibold text-teal-800 underline underline-offset-4"
            onClick={() => { setFocus(null); setView(undefined); }}>
            {copy.backToLatest}
          </button>
        )}
      </div>
      <details className="rounded-lg border border-zinc-200">
        <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold text-zinc-800">{copy.mapControls}</summary>
        <div className="grid gap-3 border-t border-zinc-200 p-3">
          {groups.length > 1 && (
            <div className="grid gap-1">
              <span id="exploration-range-label">{copy.focusRange}</span>
              <button type="button" className={pickerButtonClass} aria-haspopup="dialog"
                data-testid="exploration-range" aria-labelledby="exploration-range-label exploration-range-value"
                aria-expanded={picker === "range"} onClick={(event) => openPicker("range", event.currentTarget)}>
                <span id="exploration-range-value">{ranges[activeGroup].label}</span><span aria-hidden="true">⌄</span>
              </button>
            </div>
          )}
          <div className="grid gap-1">
            <span id="exploration-workout-label">{copy.focus}</span>
            <button type="button" className={pickerButtonClass} aria-haspopup="dialog"
              data-testid="exploration-workout" aria-labelledby="exploration-workout-label exploration-workout-value"
              aria-expanded={picker === "workout"} onClick={(event) => openPicker("workout", event.currentTarget)}>
              <span id="exploration-workout-value">{currentDate}</span><span aria-hidden="true">⌄</span>
            </button>
          </div>
          {picker && <SelectSheet
            title={picker === "range" ? copy.focusRange : copy.focus}
            value={String(picker === "range" ? activeGroup : current.id)}
            options={picker === "range" ? ranges : choices}
            onClose={closePicker}
            onSelect={(value) => {
              setFocus(picker === "range" ? groups[Number(value)][0].id : Number(value));
              setView(undefined);
            }}
            focusSelection
            panelClassName="flex max-h-[75dvh] w-full max-w-md flex-col rounded-t-hero border border-line bg-white text-zinc-900 shadow-float sm:rounded-hero"
          />}
          <svg
            role="img" aria-label={copy.gridPreview} aria-describedby="exploration-focus-description exploration-legend"
            data-testid="local-exploration" viewBox={`0 0 ${COLS * SIZE} ${ROWS * SIZE}`}
            className="w-full rounded-lg bg-slate-100"
          >
            {Array.from({ length: ROWS - 1 }, (_, i) => <path key={`r${i}`} d={`M0,${(i + 1) * SIZE}h${COLS * SIZE}`} stroke="#cbd5e1" />)}
            {Array.from({ length: COLS - 1 }, (_, i) => <path key={`c${i}`} d={`M${(i + 1) * SIZE},0v${ROWS * SIZE}`} stroke="#cbd5e1" />)}
            {cells.map(({ key, x, y, count, isNew }) => (
              <g key={key}>
                <rect x={x * SIZE + 1} y={y * SIZE + 1} width={SIZE - 2} height={SIZE - 2} rx="2" fill={isNew ? COLORS.latestNew : COLORS.visited} />
                <title>{isNew ? copy.latestNew : number.format(count)}</title>
                {isNew ? (
                  <path data-testid="exploration-new-cell"
                    d={`M${x * SIZE + 5},${y * SIZE + 9}h8m-4,-4v8`}
                    stroke="white" strokeWidth="1.8" strokeLinecap="round" />
                ) : (
                  <text x={(x + .5) * SIZE} y={(y + .7) * SIZE} fill="white" fontSize={count >= 10 ? 7 : 9} textAnchor="middle"
                    textLength={count >= 1000 ? SIZE - 3 : undefined} lengthAdjust="spacingAndGlyphs">
                    {number.format(count)}
                  </text>
                )}
              </g>
            ))}
          </svg>
          {cells.length === 0 && <p>{copy.mapEmpty}</p>}
          <ul id="exploration-legend" className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-700">
            {isLatest && latestNew.size > 0 && (
              <li className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="grid h-4 w-4 shrink-0 place-items-center rounded-sm text-sm leading-none font-bold text-white"
                  style={{ backgroundColor: COLORS.latestNew }}>+</span>
                {copy.latestNew}
              </li>
            )}
            <li className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="grid h-4 w-4 shrink-0 place-items-center rounded-sm text-[10px] leading-none text-white"
                style={{ backgroundColor: COLORS.visited }}>2</span>
              {copy.visitNumber}
            </li>
          </ul>
          <div className="flex flex-wrap gap-1">
            {([
              [copy.north, "↑", 8, 0], [copy.west, "←", 0, -12], [copy.east, "→", 0, 12], [copy.south, "↓", -8, 0],
            ] as const).map(([label, symbol, dy, dx]) => (
              <button
                key={symbol} type="button" aria-label={label}
                className="h-11 w-11 rounded-lg border border-zinc-300 text-lg font-semibold text-zinc-800 hover:bg-zinc-100"
                onClick={() => setView({ anchor, row: Math.max(-90_000, Math.min(89_999, row + dy)), col: wrapColumn(col + dx) })}
              >{symbol}</button>
            ))}
          </div>
          {moved && (
            <button type="button" className="min-h-11 justify-self-start text-start font-semibold text-teal-800 underline underline-offset-4"
              onClick={() => setView(undefined)}>{copy.focus}</button>
          )}
          {visited.length > cells.length && (
            <button
              type="button" className="min-h-11 justify-self-start rounded-lg border border-zinc-300 px-3 font-semibold text-zinc-800"
              onClick={() => {
                const visible = new Set(cells.map(({ key }) => key));
                let next = (jump + 1) % visited.length;
                while (visible.has(visited[next])) next = (next + 1) % visited.length;
                const [row, col] = coords(visited[next]);
                setJump(next);
                setView({ anchor, row, col });
              }}
            >{copy.nextArea}</button>
          )}
        </div>
      </details>
      <details className="border-t border-zinc-200">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-zinc-800">{copy.gridDetails}</summary>
        <div className="grid gap-2 pb-3">
          <p className="font-semibold text-teal-800">{copy.privacy}</p>
          <p>{copy.exploreInfo}</p>
          <p>{copy.period} · {dayFormat.formatRange(...period)}</p>
          <p>{copy.visited} · {number.format(visited.length)}</p>
        </div>
      </details>
    </>
  );
});

function Exploration({ result, refreshing, refresh }: ReturnType<typeof useWorkoutExploration>) {
  const { locale } = useLocale();
  const copy = workoutInsightsCopy[locale];
  return (
    <div className="grid min-w-0 gap-3 px-4 pb-4 text-xs leading-relaxed text-zinc-600">
      {result.status === "loading" && <p role="status">{copy.exploreLoading}</p>}
      {result.status === "error" && <p role="alert">{copy.exploreError}</p>}
      {result.status === "ready" && result.data.workouts.length === 0 && (
        <div className="rounded-xl bg-emerald-50 p-3.5 text-emerald-950">
          <h3 className="text-base font-bold">{copy.nextRun}</h3>
          <p className="mt-1 text-sm">{copy.fillWithGps}</p>
          <a href="/workout" className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-emerald-800 px-3 text-sm font-semibold text-white">
            {copy.startWorkout}
          </a>
        </div>
      )}
      {result.status === "ready" && result.data.workouts.length > 0 && <ExplorationMap data={result.data} />}
      {result.status !== "loading" && (
        <button
          type="button" className="min-h-11 justify-self-start rounded-lg border border-zinc-300 px-3 font-semibold text-zinc-800 disabled:opacity-60"
          onClick={refresh} disabled={refreshing}
        >{refreshing ? copy.exploreLoading : copy.refresh}</button>
      )}
    </div>
  );
}

export function ExplorationCard({ user }: { user: User }) {
  const { locale } = useLocale();
  const copy = workoutInsightsCopy[locale];
  const [open, setOpen] = useState(false);
  const exploration = useWorkoutExploration(user, open);
  return (
    <section className="mt-4 min-w-0 rounded-xl border border-zinc-200 bg-white" data-testid="exploration-card">
      <h2>
        <button
          type="button" aria-expanded={open} aria-controls="records-exploration"
          className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-start text-sm font-semibold text-zinc-900"
          onClick={() => setOpen(!open)}
        >{open ? copy.explore : copy.exploreAction}<span aria-hidden="true">{open ? "−" : "+"}</span></button>
      </h2>
      <div id="records-exploration" hidden={!open}>
        {(open || exploration.result.status === "ready") && <Exploration {...exploration} />}
      </div>
    </section>
  );
}
