import type { LatLng } from "./workoutSessionModels";

export const ROUTE_GAP_METERS = 120;

export function validRouteCoordinates(point: LatLng | null | undefined): point is LatLng {
  return point != null && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90
    && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180;
}

export function hasRouteTime(point: LatLng): point is LatLng & { t: number } {
  return Number.isSafeInteger(point.t) && point.t! >= 0;
}
