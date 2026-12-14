"use client";

import { memo, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { WorkoutDetail } from "@/lib/api/types";
import { useLocale } from "@/lib/i18n";
import { workoutInsightsCopy, type WorkoutInsightsCopy } from "@/lib/i18n/workoutInsightsCopy";
import { useUnit } from "@/lib/UnitContext";
import { formatDistance, formatGapDistance, formatPaceSecPerUnit, KM_PER_MI } from "@/lib/units";
import { formatClock } from "@/lib/workoutDisplay";
import {
  buildReplay, compareReplayCourses, replayFrame, replayPosition, workoutPaceSections, wrapLongitude,
  type CourseMatch, type ReplayTrack,
} from "@/lib/workoutInsights";
import { getWorkoutInsights, subscribeWorkoutInsights, type SavedInsight } from "@/lib/workoutInsightsStore";
import type { LatLng } from "@/lib/workoutSessionModels";
import { InsightLegend } from "@/app/_components/InsightLegend";

const CURRENT = "#0f766e";
const PRIOR = "#7e22ce";
const COLORS = { faster: "#047857", steady: "#2563eb", slower: "#b45309", unknown: "#64748b" };
const BUTTON = "min-h-11 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-800 hover:bg-zinc-100";
const EMPTY: SavedInsight[] = [];

function projector(points: LatLng[]) {
  const lon = points[0]?.lng ?? 0;
  const lat = points[0]?.lat ?? 0;
  const ratio = Math.max(0.01, Math.cos(lat * Math.PI / 180));
  let west = 0, east = 0, north = 0, south = 0;
  for (const p of points) {
    const x = wrapLongitude(p.lng - lon) * ratio;
    const y = p.lat - lat;
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, y);
    north = Math.max(north, y);
  }
  const scale = Math.min(294 / Math.max(1e-6, east - west), 148 / Math.max(1e-6, north - south));
  return (point: LatLng) => [
    Math.round((160 + (wrapLongitude(point.lng - lon) * ratio - (east + west) / 2) * scale) * 10) / 10,
    Math.round((87 - (point.lat - lat - (north + south) / 2) * scale) * 10) / 10,
  ];
}

function traceLine(track: ReplayTrack, project: ReturnType<typeof projector>) {
  return track.map((p, i) => `${i === 0 || p[4] ? "M" : "L"}${project(replayPosition(p)).join(",")}`).join("");
}

function ReplayPlayer({ current, prior, copy }: {
  current: ReplayTrack;
  prior: SavedInsight | undefined;
  copy: WorkoutInsightsCopy;
}) {
  const { unit } = useUnit();
  const { locale } = useLocale();
  const previous = prior?.replay;
  const duration = Math.max(current.at(-1)![2], previous?.at(-1)?.[2] ?? 0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const isPlaying = playing && time < duration;
  const graph = useMemo(() => {
    const project = projector([...current, ...(previous ?? [])].map(replayPosition));
    return { project, currentLine: traceLine(current, project), priorLine: previous && traceLine(previous, project) };
  }, [current, previous]);

  useEffect(() => {
    if (!isPlaying) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = (now - last) * 30;
      last = now;
      setTime((value) => Math.min(duration, value + delta));
    }, 50);
    return () => window.clearInterval(timer);
  }, [isPlaying, duration]);

  const currentFrame = replayFrame(current, time);
  const priorFrame = previous && replayFrame(previous, time);
  const currentDot = currentFrame && graph.project(currentFrame.position);
  const priorDot = priorFrame && graph.project(priorFrame.position);
  const delta = currentFrame && priorFrame ? currentFrame.meters - priorFrame.meters : null;
  const day = prior && new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" })
    .format(new Date(prior.day + "T00:00:00Z"));

  function toggle() {
    if (isPlaying) {
      setPlaying(false);
    } else {
      if (time === duration) setTime(0);
      setPlaying(true);
    }
  }

  return (
    <>
      <svg role="img" aria-label={copy.replay} viewBox="0 0 320 174" className="w-full rounded-xl bg-slate-100" data-testid="local-replay">
        <path d={graph.priorLine} fill="none" stroke={PRIOR} strokeWidth="2" strokeDasharray="4 3" opacity=".65" />
        <path d={graph.currentLine} fill="none" stroke={CURRENT} strokeWidth="2" opacity=".7" />
        {priorDot && <circle cx={priorDot[0]} cy={priorDot[1]} r="7" fill="white" stroke={PRIOR} strokeWidth="3" />}
        {currentDot && <circle cx={currentDot[0]} cy={currentDot[1]} r="4" fill={CURRENT} stroke="white" strokeWidth="1.25" />}
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-700">
        <InsightLegend color={CURRENT}>{copy.current}</InsightLegend>
        {prior && <InsightLegend color={PRIOR}>{copy.prior} · {day}</InsightLegend>}
      </div>
      <p className="text-xs text-zinc-600">{copy.replayTime}</p>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm tabular-nums">
        <span data-testid="replay-clock">{formatClock(Math.floor(time / 1000))} / {formatClock(Math.floor(duration / 1000))}</span>
        {previous && (
          <span data-testid="replay-gap" className="min-w-0 text-xs text-zinc-700">
            {copy.gap} · {delta == null ? "—" : `${formatGapDistance(Math.abs(delta), unit)}${Math.round(delta) === 0 ? "" : ` · ${delta > 0 ? copy.current : copy.prior}`}`}
          </span>
        )}
      </div>
      <input
        aria-label={copy.timeline}
        aria-valuetext={formatClock(Math.floor(time / 1000))}
        className="h-8 w-full cursor-pointer accent-teal-700"
        type="range" min={0} max={duration} step={1} value={Math.round(time)}
        onChange={(event) => { setPlaying(false); setTime(event.currentTarget.valueAsNumber); }}
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BUTTON} onClick={toggle}>{isPlaying ? copy.pause : copy.play}</button>
        <button type="button" className={BUTTON} onClick={() => { setTime(0); setPlaying(true); }}>{copy.restart}</button>
      </div>
    </>
  );
}

function findPrior(detail: WorkoutDetail, replay: ReplayTrack, records: SavedInsight[]) {
  let reason: CourseMatch | "noPrevious" = "noPrevious";
  const started = Date.parse(detail.startedAt);
  for (const entry of records) {
    if (entry.id === detail.id || Date.parse(entry.startedAt) >= started) continue;
    const match = compareReplayCourses(replay, entry.replay);
    if (match === "match") return { prior: entry, reason: null };
    if (reason === "noPrevious" || match === "reverse" || (match === "different" && reason === "insufficient")) reason = match;
  }
  return { prior: undefined, reason };
}

function Replay({ detail, uid, copy }: { detail: WorkoutDetail; uid: string; copy: WorkoutInsightsCopy }) {
  const records = useSyncExternalStore(subscribeWorkoutInsights, () => getWorkoutInsights(uid), () => EMPTY);
  const replay = useMemo(() => buildReplay(detail.path), [detail.path]);
  const { prior, reason } = useMemo(() => findPrior(detail, replay, records), [detail, replay, records]);
  if (!detail.path.length || detail.workoutType !== "GPS") return <p className="text-sm text-zinc-600">{copy.noGps}</p>;
  if (!replay.length) return <p className="text-sm text-zinc-600">{copy.noTime}</p>;
  return (
    <>
      {reason && <p className="text-sm text-zinc-600">{copy[reason]}</p>}
      <ReplayPlayer key={prior?.id ?? "solo"} current={replay} prior={prior} copy={copy} />
    </>
  );
}

const PaceAnalysis = memo(function PaceAnalysis({ detail, copy }: { detail: WorkoutDetail; copy: WorkoutInsightsCopy }) {
  const { unit } = useUnit();
  const groups = useMemo(() => workoutPaceSections(detail.path), [detail.path]);
  const graph = useMemo(() => {
    const project = projector(groups.flatMap(({ edges }) => edges.flatMap(({ from, to }) => [from, to])));
    const paces = groups.flatMap(({ paceSec }) => paceSec == null ? [] : [paceSec]).sort((a, b) => a - b);
    const median = paces.length ? (paces[Math.floor((paces.length - 1) / 2)] + paces[Math.floor(paces.length / 2)]) / 2 : 0;
    return groups.map(({ paceSec, edges, distanceM }) => {
      const tone = paceSec == null ? "unknown" : paceSec < median * 0.95 ? "faster" : paceSec > median * 1.05 ? "slower" : "steady";
      let line = "";
      let last = "";
      for (const edge of edges) {
        const from = project(edge.from).join(",");
        const to = project(edge.to).join(",");
        if (from !== last) line += `M${from}`;
        line += `L${to}`;
        last = to;
      }
      return { tone, line, paceSec, distanceM } as const;
    });
  }, [groups]);
  if (detail.workoutType !== "GPS" || !detail.path.length) return <p className="text-sm text-zinc-600">{copy.noGps}</p>;
  if (!graph.length) return <p className="text-sm text-zinc-600">{copy.unknown}</p>;
  return (
    <>
      <p className="text-sm text-zinc-600">{copy.paceInfo}</p>
      <svg role="img" aria-label={copy.pace} viewBox="0 0 320 174" className="w-full rounded-xl bg-slate-100" data-testid="local-pace">
        {graph.map(({ line, tone }, i) => <path key={i} d={line} fill="none" stroke={COLORS[tone]} strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" />)}
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-700">
        {(Object.keys(COLORS) as (keyof typeof COLORS)[]).map((tone) => <InsightLegend key={tone} color={COLORS[tone]}>{copy[tone]}</InsightLegend>)}
      </div>
      <ol className="divide-y divide-zinc-200 text-sm tabular-nums">
        {graph.map(({ tone, paceSec, distanceM }, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2">
            <span>{copy.segment} {i + 1} · {formatDistance(distanceM, unit)}</span>
            <InsightLegend color={COLORS[tone]}>
              {paceSec == null ? copy.unknown : `${formatPaceSecPerUnit(paceSec * (unit === "mi" ? KM_PER_MI : 1))} /${unit}`}
            </InsightLegend>
          </li>
        ))}
      </ol>
    </>
  );
});

export function WorkoutInsights({ detail, uid }: { detail: WorkoutDetail; uid: string }) {
  const { locale } = useLocale();
  const copy = workoutInsightsCopy[locale];
  const [open, setOpen] = useState<"replay" | "pace" | null>(null);
  return (
    <div className="mt-4 grid gap-2" data-testid="workout-insights">
      {(["replay", "pace"] as const).map((panel) => (
        <section key={panel} className="min-w-0 rounded-xl border border-zinc-200 bg-white">
          <h2>
            <button
              type="button" aria-expanded={open === panel} aria-controls={`workout-insight-${panel}`}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-start text-sm font-semibold text-zinc-900"
              onClick={() => setOpen(open === panel ? null : panel)}
            >
              {copy[panel]} <span aria-hidden="true">{open === panel ? "−" : "+"}</span>
            </button>
          </h2>
          <div id={`workout-insight-${panel}`} hidden={open !== panel}>
            {open === panel && (
              <div className="grid min-w-0 gap-3 px-4 pb-4">
                {panel === "replay" ? <Replay detail={detail} copy={copy} uid={uid} /> : <PaceAnalysis detail={detail} copy={copy} />}
              </div>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
