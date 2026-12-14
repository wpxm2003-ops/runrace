import { computeKmSplits } from "./workoutPathAnalysis";
import { creditedSegmentMeters, haversineMeters, isPathBreak } from "./workoutPath";
import type { LatLng } from "./workoutSessionModels";

export const wrapLongitude = (degrees: number) => ((degrees + 540) % 360) - 180;

function validPoint(point: LatLng) {
  return Number.isFinite(point.lat) && Math.abs(point.lat) <= 90
    && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180;
}

function hasTime(point: LatLng): point is LatLng & { t: number } {
  return Number.isFinite(point.t) && point.t! >= 0;
}

export function interpolatePoint(a: LatLng, b: LatLng, fraction: number): LatLng {
  return {
    lat: a.lat + (b.lat - a.lat) * fraction,
    lng: wrapLongitude(a.lng + wrapLongitude(b.lng - a.lng) * fraction),
  };
}

function suspectSpeed(a: LatLng, b: LatLng, meters: number) {
  return hasTime(a) && hasTime(b) && meters >= 4 && meters > (b.t - a.t) * 0.012;
}

export type ReplayPoint = [lat: number, lng: number, ms: number, meters: number, gap?: 1];
export type ReplayTrack = ReplayPoint[];

/** Only recorded active time is used. The saved comparison trace has ~5 m coordinate precision. */
export function buildReplay(path: LatLng[], limit?: number): ReplayTrack {
  const points: ReplayTrack = [];
  let previous: (LatLng & { t: number }) | undefined;
  let base = 0;
  let distance = 0;
  let unobserved = false;
  for (const point of path) {
    if (!validPoint(point) || !hasTime(point) || (previous && point.t <= previous.t)) {
      if (previous && point.lat === previous.lat && point.lng === previous.lng && point.t === previous.t) continue;
      unobserved = true;
      continue;
    }
    const meters = previous ? creditedSegmentMeters(previous, point) : 0;
    const gap = previous && (unobserved || !Number.isFinite(meters) || isPathBreak(previous, point) || suspectSpeed(previous, point, meters));
    if (!previous) base = point.t;
    distance += gap ? 0 : meters;
    const entry: ReplayPoint = [point.lat, point.lng, point.t - base, distance];
    if (gap) entry.push(1);
    points.push(entry);
    previous = point;
    unobserved = false;
  }
  if (distance < 4 || points.length < 2 || unobserved) return [];
  if (!limit) return points;
  if (distance < 500) return [];
  // Preserve both sides of each tracking gap and bound local storage per workout.
  const mandatory = new Set([0, points.length - 1]);
  points.forEach((point, i) => {
    if (point[4]) {
      mandatory.add(i - 1);
      mandatory.add(i);
    }
  });
  if (mandatory.size > limit / 2) return [];
  const stride = Math.max(1, Math.ceil(points.length / (limit - mandatory.size)));
  let last = 0;
  const sampled = points.filter((point, i) => {
    if (last < 0 || (i % stride !== 0 && !mandatory.has(i))) return false;
    for (let j = last + 1; j < i; j++) {
      const previous = points[last];
      const actual = points[j];
      const fraction = (actual[2] - previous[2]) / (point[2] - previous[2]);
      const projected = interpolatePoint(replayPosition(previous), replayPosition(point), fraction);
      if (haversineMeters(projected, replayPosition(actual)) > 15
        || Math.abs(actual[3] - (previous[3] + (point[3] - previous[3]) * fraction)) > 15) {
        last = -1;
        break;
      }
    }
    if (last >= 0) last = i;
    return true;
  });
  if (last < 0) return [];
  return sampled.map(([lat, lng, ms, meters, gap]) => {
    const point: ReplayPoint = [Math.round(lat * 20_000) / 20_000, Math.round(lng * 20_000) / 20_000, ms, Math.round(meters * 10) / 10];
    if (gap) point.push(gap);
    return point;
  });
}

function lowerBound(track: ReplayTrack, key: 2 | 3, value: number) {
  let lo = 0;
  let hi = track.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid][key] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export const replayPosition = ([lat, lng]: ReplayPoint): LatLng => ({ lat, lng });

export function replayFrame(track: ReplayTrack, time: number) {
  const index = lowerBound(track, 2, time);
  const point = track[index];
  if (index === 0 || time >= point[2]) return { position: replayPosition(point), meters: point[3] };
  if (point[4]) return null;
  const previous = track[index - 1];
  const fraction = (time - previous[2]) / (point[2] - previous[2]);
  return {
    position: interpolatePoint(replayPosition(previous), replayPosition(point), fraction),
    meters: previous[3] + (point[3] - previous[3]) * fraction,
  };
}

function positionAtDistance(track: ReplayTrack, distance: number) {
  const index = lowerBound(track, 3, distance);
  const point = track[index];
  const prev = track[index - 1];
  if (!prev || point[3] === distance || point[3] === prev[3]) return replayPosition(point);
  return interpolatePoint(replayPosition(prev), replayPosition(point), (distance - prev[3]) / (point[3] - prev[3]));
}

export type CourseMatch = "match" | "different" | "reverse" | "insufficient";

export function compareReplayCourses(current: ReplayTrack, prior: ReplayTrack): CourseMatch {
  const a = current.at(-1)?.[3] ?? 0;
  const b = prior.at(-1)?.[3] ?? 0;
  if (a < 500 || b < 500 || current.length < 4 || prior.length < 4) return "insufficient";
  // Pause anchors at nearly the same spot can still be compared. Missing movement cannot.
  const hasLargeGap = (track: ReplayTrack) => track.some((point, i) => point[4] &&
    haversineMeters(replayPosition(track[i - 1]), replayPosition(point)) > 15);
  if (hasLargeGap(current) || hasLargeGap(prior)) return "insufficient";
  if (Math.abs(a - b) > Math.min(150, Math.max(a, b) * 0.08)) return "different";
  function aligned(reverse: boolean) {
    const steps = Math.min(512, Math.max(24, Math.ceil(a / 30)));
    let within = 0;
    for (let i = 0; i <= steps; i++) {
      const fraction = i / steps;
      const distance = haversineMeters(positionAtDistance(current, a * fraction),
        positionAtDistance(prior, b * (reverse ? 1 - fraction : fraction)));
      if (distance > 55 || ((i === 0 || i === steps) && distance > 30)) return false;
      if (distance <= 28) within++;
    }
    return within >= (steps + 1) * 0.95;
  }
  const forward = aligned(false);
  const reverse = aligned(true);
  if (forward && !reverse) return "match";
  if (reverse && !forward) return "reverse";
  return forward ? "insufficient" : "different";
}

type PaceEdge = { from: LatLng; to: LatLng };
export type PaceSection = {
  distanceM: number;
  paceSec: number | null;
  edges: PaceEdge[];
};

export function workoutPaceSections(path: LatLng[]): PaceSection[] {
  if (!path.every(validPoint)) return [];
  // Keep split boundaries on the same credited route. A placeholder time
  // lets later, fully observed splits survive a missing timestamp.
  let previousTime = 0;
  const splits = computeKmSplits(path.map((point) => {
    if (hasTime(point)) previousTime = point.t;
    return { ...point, t: previousTime };
  }));
  const groups: (PaceSection & { unreliable: boolean })[] = [];
  let distance = 0;
  let unobserved = false;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const to = path[i];
    const meters = creditedSegmentMeters(from, to);
    const unreliable = !hasTime(from) || !hasTime(to) || to.t < from.t
      || suspectSpeed(from, to, meters)
      || (isPathBreak(from, to) && !to.breakBefore);
    if (meters === 0) {
      if (unreliable && distance > 0 && distance % 1000 !== 0) groups.at(-1)!.unreliable = true;
      else unobserved ||= unreliable;
      continue;
    }
    let walked = 0;
    while (walked < meters) {
      const index = Math.floor(distance / 1000);
      const boundary = (index + 1) * 1000;
      const group = groups[index] ??= { distanceM: 0, paceSec: null, edges: [], unreliable: false };
      const before = walked;
      const reachesBoundary = distance + (meters - walked) >= boundary;
      walked = reachesBoundary ? Math.min(meters, walked + (boundary - distance)) : meters;
      group.edges.push({ from: interpolatePoint(from, to, before / meters), to: interpolatePoint(from, to, walked / meters) });
      group.distanceM += walked - before;
      group.unreliable ||= unreliable || unobserved;
      unobserved = false;
      distance = reachesBoundary ? boundary : distance + (walked - before);
    }
  }
  return groups.map(({ distanceM, edges, unreliable }, i) => {
    const pace = splits[i]?.paceSec;
    return { distanceM: Math.round(distanceM), edges, paceSec: !unreliable && pace > 0 ? pace : null };
  });
}

export function exploredCells(path: LatLng[]): string[] {
  const cellWalked = new Map<string, { meters: number; first: LatLng; span: number }>();
  // GPS traces need at least 20 m well inside a cell to count a visit. Paths
  // along a boundary, stationary jitter, and uncredited jumps earn no cells.
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    if (!validPoint(a) || !validPoint(b)) continue;
    const meters = creditedSegmentMeters(a, b);
    if (!Number.isFinite(meters) || meters < 4 || suspectSpeed(a, b, meters)) continue;
    const steps = Math.ceil(meters / 4);
    for (let j = 0; j < steps; j++) {
      const { lat, lng } = interpolatePoint(a, b, (j + 0.5) / steps);
      const row = Math.floor(lat * 1000);
      const col = Math.floor(lng * 1000);
      const latInside = lat * 1000 - row;
      const lngInside = lng * 1000 - col;
      const lngMargin = 0.09 / Math.cos(lat * Math.PI / 180);
      if (latInside < 0.09 || latInside > 0.91 || lngInside < lngMargin || lngInside > 1 - lngMargin) continue;
      const cell = `${row}:${col}`;
      const visit = cellWalked.get(cell) ?? { meters: 0, first: { lat, lng }, span: 0 };
      visit.meters += meters / steps;
      visit.span = Math.max(visit.span, haversineMeters(visit.first, { lat, lng }));
      cellWalked.set(cell, visit);
    }
  }
  return [...cellWalked].filter(([, visit]) => visit.meters >= 20 && visit.span >= 16).map(([cell]) => cell);
}
