import type { LatLng } from "@/lib/workoutTrack";
import { METERS_PER_MI, type DistanceUnit } from "@/lib/units";

export const STREET_COLORS = { previous: "#414e7d", discovered: "#ff5b16", casing: "#fff" };

export type ExplorationLayer = {
  network: LatLng[][];
  previous: LatLng[][];
  discovered: LatLng[][];
  cumulative: boolean;
  focusPath?: LatLng[];
  bubble?: { point: LatLng; label: string };
};

export function explorationFocusPath(raw: LatLng[], usable: LatLng[]): LatLng[] | undefined {
  if (usable.length < 2) return undefined;
  const reference = usable[0];
  const longitude = (point: LatLng) => point.lng + 360 * Math.round((reference.lng - point.lng) / 360);
  let south = reference.lat;
  let north = reference.lat;
  let east = reference.lng;
  let west = reference.lng;
  for (const point of usable) {
    south = Math.min(south, point.lat);
    north = Math.max(north, point.lat);
    west = Math.min(west, longitude(point));
    east = Math.max(east, longitude(point));
  }
  const latMargin = Math.max(.00025, (north - south) * .1);
  const lngMargin = Math.max(.00025 / Math.max(.01, Math.cos(reference.lat * Math.PI / 180)), (east - west) * .1);
  return raw.some((point) => point.lat < south - latMargin || point.lat > north + latMargin ||
    longitude(point) < west - lngMargin || longitude(point) > east + lngMargin) ? usable : undefined;
}

// Each line starts with absolute coordinates, followed by 1e-6 degree deltas.
export function decodeStreetLine(line: string): LatLng[] {
  const points: LatLng[] = [];
  let lat = 0;
  let lng = 0;
  let latitude = true;
  let value = 0;
  let shift = 0;
  for (const char of line) {
    const next = char.charCodeAt(0) - 63;
    value |= (next & 31) << shift;
    if (next >= 32) {
      shift += 5;
      continue;
    }
    const delta = (value >>> 1) ^ -(value & 1);
    if (latitude) lat += delta;
    else {
      lng += delta;
      const longitude = lng / 1e6;
      const last = points.at(-1)?.lng ?? longitude;
      points.push({ lat: lat / 1e6, lng: longitude + 360 * Math.round((last - longitude) / 360) });
    }
    latitude = !latitude;
    shift = 0;
    value = 0;
  }
  return points;
}

export function streetDistance(meters: number, unit: DistanceUnit, locale: string) {
  const imperial = unit === "mi";
  const major = imperial ? METERS_PER_MI : 1000;
  const small = meters < major;
  const value = small ? Math.round(imperial ? meters * 3.28084 : meters) : meters / major;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: small ? 0 : 2 }).format(value)
    + " " + (small ? (imperial ? "ft" : "m") : unit);
}
