import type { LatLng } from "./workoutSessionModels";
import { ROUTE_GAP_METERS } from "./routePoint";

const MIN_MOVE_METERS = 4;
const EARTH_RADIUS_M = 6_371_000;
const KOREA_MAINLAND = { minLat: 33, maxLat: 38.75, minLng: 124.5, maxLng: 129.7 };
const KOREA_ULLEUNG_DOKDO = { minLat: 36.9, maxLat: 37.7, minLng: 130.6, maxLng: 132.0 };
const JAPAN_NORTHWEST_ISLANDS = { minLat: 33.0, maxLat: 34.85, minLng: 128.8, maxLng: 129.7 };

function inBox(point: LatLng, box: { minLat: number; maxLat: number; minLng: number; maxLng: number }) {
  return point.lat >= box.minLat && point.lat <= box.maxLat
    && point.lng >= box.minLng && point.lng <= box.maxLng;
}

export function isInKorea(point: LatLng): boolean {
  return !inBox(point, JAPAN_NORTHWEST_ISLANDS)
    && (inBox(point, KOREA_MAINLAND) || inBox(point, KOREA_ULLEUNG_DOKDO));
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

/**
 * 연속한 두 경로 점이 이보다 멀면 추적 공백으로 보고 거리를 인정하지 않는다(지도에선 점선).
 * GPS는 약 1초마다(네이티브 interval 1s·distanceFilter 5m, 웹 watchPosition) 오고 경로 점은
 * 4m마다 쌓인다. 거리를 인정하는 최고 속도(약 5.8m/s, 넘으면 안티치트 차단)로도 120m를 벌리려면
 * 20초 넘게 위치가 끊겨야 하므로, 정상 러닝의 연속 점은 이 값에 닿지 않는다.
 */
const MAP_GAP_THRESHOLD_M = ROUTE_GAP_METERS;

export function isPathBreak(previous: LatLng, current: LatLng, threshold = MAP_GAP_THRESHOLD_M) {
  return current.breakBefore === true || haversineMeters(previous, current) > threshold;
}

export function creditedSegmentMeters(previous: LatLng, current: LatLng, threshold = MAP_GAP_THRESHOLD_M) {
  return isPathBreak(previous, current, threshold) ? 0 : haversineMeters(previous, current);
}

/** 끊김 구간까지 직선으로 더한 원거리. 앱 코드는 credited 버전을 쓰며, 이건 테스트의 비교 기준용이다. */
export function pathDistanceMeters(points: LatLng[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += haversineMeters(points[i - 1], points[i]);
  return sum;
}

export function creditedPathDistanceMeters(points: LatLng[], threshold = MAP_GAP_THRESHOLD_M): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += creditedSegmentMeters(points[i - 1], points[i], threshold);
  return sum;
}

export type PathSegments = { solidLines: LatLng[][]; gapLines: LatLng[][] };

export function splitPathAtGaps(path: LatLng[], threshold = MAP_GAP_THRESHOLD_M): PathSegments {
  const solidLines: LatLng[][] = [];
  const gapLines: LatLng[][] = [];
  let run: LatLng[] = [];
  for (let i = 0; i < path.length; i++) {
    if (i === 0) { run = [path[0]]; continue; }
    if (isPathBreak(path[i - 1], path[i], threshold)) {
      if (run.length >= 2) solidLines.push(run);
      // 단절이 이어지면(안티치트 차단 점이 연달아 쌓인 구간) 점마다 선을 만들지 않고 점선 하나로 잇는다.
      const lastGap = gapLines[gapLines.length - 1];
      if (lastGap && lastGap[lastGap.length - 1] === path[i - 1]) lastGap.push(path[i]);
      else gapLines.push([path[i - 1], path[i]]);
      run = [path[i]];
    } else run.push(path[i]);
  }
  if (run.length >= 2) solidLines.push(run);
  return { solidLines, gapLines };
}

export function pathBoundsKey(path: LatLng[]): string {
  if (path.length === 0) return "";
  const first = path[0];
  const last = path[path.length - 1];
  return `${path.length}:${first.lat},${first.lng}:${last.lat},${last.lng}`;
}

export function shouldAppendPoint(previous: LatLng | null, next: LatLng): boolean {
  return previous == null || haversineMeters(previous, next) >= MIN_MOVE_METERS;
}
