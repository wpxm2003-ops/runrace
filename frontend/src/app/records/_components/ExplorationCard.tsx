"use client";

import type { User } from "firebase/auth";
import { memo, useMemo, useRef, useState } from "react";
import { InsightLegend } from "@/app/_components/InsightLegend";
import { SelectSheet } from "@/app/_components/ui/SelectSheet";
import type { WorkoutExploration } from "@/lib/api/workouts";
import { useLocale } from "@/lib/i18n";
import { workoutInsightsCopy } from "@/lib/i18n/workoutInsightsCopy";
import { useWorkoutExploration } from "./useWorkoutExploration";

const COLORS = { latestNew: "#047857", once: "#2563eb", repeated: "#7e22ce" };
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
  const activeGroup = Math.floor(currentIndex / WORKOUTS_PER_GROUP);
  const anchor = `${current.id}:${current.center}`;
  const [row, col] = view?.anchor === anchor ? [view.row, view.col] : coords(current.center);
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
  const pickerButtonClass = "min-h-11 min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-left text-sm text-zinc-900";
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
  const cells: { key: string; x: number; y: number; count: number; color: string }[] = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const key = `${startRow - y}:${wrapColumn(startCol + x)}`;
      const count = visits[key];
      if (!count) continue;
      const color = count > 1 ? COLORS.repeated : latestNew.has(key) ? COLORS.latestNew : COLORS.once;
      cells.push({ key, x, y, count, color });
    }
  }
  return (
    <>
      <p>{copy.period} · {dayFormat.formatRange(...period)}</p>
      <dl className="grid grid-cols-2 gap-2 text-zinc-800">
        {[{ label: copy.visited, value: visited.length }, { label: copy.newCells, value: latestNew.size }].map(({ label, value }) => (
          <div key={label} className="rounded-lg bg-zinc-100 px-3 py-2">
            <dt>{label}</dt>
            <dd className="text-lg font-bold tabular-nums">{number.format(value)}</dd>
          </div>
        ))}
      </dl>
      {groups.length > 1 && (
        <div className="grid gap-1">
          <span id="exploration-range-label">{copy.focusRange}</span>
          <button type="button" className={pickerButtonClass} aria-haspopup="dialog"
            data-testid="exploration-range" aria-labelledby="exploration-range-label exploration-range-value"
            aria-expanded={picker === "range"} onClick={(event) => openPicker("range", event.currentTarget)}>
            <span id="exploration-range-value">{ranges[activeGroup].label}</span>
          </button>
        </div>
      )}
      <div className="grid gap-1">
        <span id="exploration-workout-label">{copy.focus}</span>
        <button type="button" className={pickerButtonClass} aria-haspopup="dialog"
          data-testid="exploration-workout" aria-labelledby="exploration-workout-label exploration-workout-value"
          aria-expanded={picker === "workout"} onClick={(event) => openPicker("workout", event.currentTarget)}>
          <span id="exploration-workout-value">{choices[currentIndex % WORKOUTS_PER_GROUP].label}</span>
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
        role="img" aria-label={copy.explore} data-testid="local-exploration"
        viewBox={`0 0 ${COLS * SIZE} ${ROWS * SIZE}`} className="w-full rounded-lg bg-slate-100"
      >
        {Array.from({ length: ROWS - 1 }, (_, i) => <path key={`r${i}`} d={`M0,${(i + 1) * SIZE}h${COLS * SIZE}`} stroke="#cbd5e1" />)}
        {Array.from({ length: COLS - 1 }, (_, i) => <path key={`c${i}`} d={`M${(i + 1) * SIZE},0v${ROWS * SIZE}`} stroke="#cbd5e1" />)}
        {cells.map(({ key, x, y, count, color }) => (
          <g key={key}>
            <rect x={x * SIZE + 1} y={y * SIZE + 1} width={SIZE - 2} height={SIZE - 2} rx="2" fill={color} />
            <title>{number.format(count)}</title>
            <text x={(x + .5) * SIZE} y={(y + .7) * SIZE} fill="white" fontSize={count >= 10 ? 7 : 9} textAnchor="middle"
              textLength={count >= 1000 ? SIZE - 3 : undefined} lengthAdjust="spacingAndGlyphs">
              {number.format(count)}
            </text>
          </g>
        ))}
      </svg>
      {cells.length === 0 && <p>{copy.mapEmpty}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {(Object.keys(COLORS) as (keyof typeof COLORS)[]).map((tone) => <InsightLegend key={tone} color={COLORS[tone]}>{copy[tone]}</InsightLegend>)}
        </div>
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
      </div>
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
    </>
  );
});

function Exploration({ result, refreshing, refresh }: ReturnType<typeof useWorkoutExploration>) {
  const { locale } = useLocale();
  const copy = workoutInsightsCopy[locale];
  return (
    <div className="grid min-w-0 gap-3 px-4 pb-4 text-xs leading-relaxed text-zinc-600">
      <p className="font-semibold text-teal-800">{copy.privacy}</p>
      <p>{copy.exploreInfo}</p>
      {(result.status !== "ready" || result.data.workouts.length === 0) && <div aria-live="polite">
        {result.status === "loading" && <p role="status">{copy.exploreLoading}</p>}
        {result.status === "error" && <p role="alert">{copy.exploreError}</p>}
        {result.status === "ready" && result.data.workouts.length === 0 && <p>{copy.exploreEmpty}</p>}
      </div>}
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
        >{copy.explore}<span aria-hidden="true">{open ? "−" : "+"}</span></button>
      </h2>
      <div id="records-exploration" hidden={!open}>
        {(open || exploration.result.status === "ready") && <Exploration {...exploration} />}
      </div>
    </section>
  );
}
