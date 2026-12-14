"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { InsightLegend } from "@/app/_components/InsightLegend";
import { useLocale } from "@/lib/i18n";
import { workoutInsightsCopy } from "@/lib/i18n/workoutInsightsCopy";
import {
  getWorkoutInsights, subscribeWorkoutInsights, summarizeExploration, type SavedInsight,
} from "@/lib/workoutInsightsStore";

const EMPTY: SavedInsight[] = [];
const COLORS = { latestNew: "#047857", once: "#2563eb", repeated: "#7e22ce" };
const COLS = 18;
const ROWS = 12;
const SIZE = 18;

function coords(cell: string) {
  return cell.split(":").map(Number);
}

const wrapColumn = (col: number) => ((col + 540_000) % 360_000) - 180_000;

function Exploration({ uid }: { uid: string }) {
  const { locale } = useLocale();
  const copy = workoutInsightsCopy[locale];
  const records = useSyncExternalStore(subscribeWorkoutInsights, () => getWorkoutInsights(uid), () => EMPTY);
  const { visits, workouts, latestNew } = useMemo(() => summarizeExploration(records), [records]);
  const [focus, setFocus] = useState<number | null>(null);
  const [offset, setOffset] = useState([0, 0]);
  const current = workouts.find(({ id }) => id === focus) ?? workouts[0];
  const formatDay = (day: string) => new Date(day + "T00:00:00Z").toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" });
  const days = workouts.map(({ day }) => day).sort();
  const number = new Intl.NumberFormat(locale);
  if (!current) {
    return <><p>{copy.exploreInfo}</p><p>{copy.exploreEmpty}</p></>;
  }
  const [row, col] = coords(current.cells[Math.floor(current.cells.length / 2)]);
  const startRow = row + offset[0] + Math.floor(ROWS / 2);
  const startCol = col + offset[1] - Math.floor(COLS / 2);
  const cells = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const key = `${startRow - y}:${wrapColumn(startCol + x)}`;
      const count = visits.get(key);
      if (!count) continue;
      const color = count > 1 ? COLORS.repeated : latestNew.has(key) ? COLORS.latestNew : COLORS.once;
      cells.push({ key, x, y, count, color });
    }
  }
  return (
    <>
      <p>{copy.exploreInfo}</p>
      <p>{copy.period} · {formatDay(days[0])}{days.length > 1 && days.at(-1) !== days[0] ? ` – ${formatDay(days.at(-1)!)}` : ""}</p>
      <dl className="grid grid-cols-2 gap-2 text-zinc-800">
        {[{ label: copy.visited, value: visits.size }, { label: copy.newCells, value: latestNew.size }].map(({ label, value }) => (
          <div key={label} className="rounded-lg bg-zinc-100 px-3 py-2">
            <dt>{label}</dt>
            <dd className="text-lg font-bold tabular-nums">{number.format(value)}</dd>
          </div>
        ))}
      </dl>
      <label className="grid gap-1">
        {copy.focus}
        <select
          className="min-h-11 min-w-0 rounded-xl border border-zinc-300 bg-white px-3 text-sm text-zinc-900"
          value={current.id}
          onChange={(event) => { setFocus(Number(event.currentTarget.value)); setOffset([0, 0]); }}
        >
          {workouts.map(({ id, startedAt, day }) => (
            <option key={id} value={id}>
              {formatDay(day)} · {new Date(startedAt).toLocaleTimeString(locale, { timeStyle: "short" })}
            </option>
          ))}
        </select>
      </label>
      <svg
        role="img" aria-label={copy.explore} data-testid="local-exploration"
        viewBox={`0 0 ${COLS * SIZE} ${ROWS * SIZE}`} className="w-full rounded-lg bg-slate-100"
      >
        {Array.from({ length: ROWS - 1 }, (_, i) => <path key={`r${i}`} d={`M0,${(i + 1) * SIZE}h${COLS * SIZE}`} stroke="#cbd5e1" />)}
        {Array.from({ length: COLS - 1 }, (_, i) => <path key={`c${i}`} d={`M${(i + 1) * SIZE},0v${ROWS * SIZE}`} stroke="#cbd5e1" />)}
        {cells.map(({ key, x, y, count, color }) => (
          <g key={key}>
            <rect x={x * SIZE + 1} y={y * SIZE + 1} width={SIZE - 2} height={SIZE - 2} rx="2" fill={color} />
            <text x={(x + .5) * SIZE} y={(y + .7) * SIZE} fill="white" fontSize={count >= 10 ? 7 : 9} textAnchor="middle">{number.format(count)}</text>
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
              onClick={() => setOffset(([y, x]) => [Math.max(-180_000, Math.min(180_000, y + dy)), wrapColumn(x + dx)])}
            >{symbol}</button>
          ))}
        </div>
      </div>
    </>
  );
}

export function ExplorationCard({ uid }: { uid: string }) {
  const { locale } = useLocale();
  const copy = workoutInsightsCopy[locale];
  const [open, setOpen] = useState(false);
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
        {open && (
          <div className="grid min-w-0 gap-3 px-4 pb-4 text-xs leading-relaxed text-zinc-600">
            <p className="font-semibold text-teal-800">{copy.privacy}</p>
            <Exploration uid={uid} />
          </div>
        )}
      </div>
    </section>
  );
}
