import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GeoCoords } from "@/lib/backgroundGeo";
import { createWorkoutPositionTracker } from "@/lib/useWorkoutPositionTracking";
import { ghostDistanceAtElapsed } from "@/lib/ghostRace";
import { initialVehicleDetectState } from "@/lib/workoutSessionMath";
import {
  computeKmSplits,
  creditedPathDistanceMeters,
  haversineMeters,
  type IdleAnchor,
  type LatLng,
  type VehicleDetectState,
  type WorkoutStatus,
} from "@/lib/workoutTrack";

const START_MS = Date.parse("2026-10-08T00:00:00Z");
/** 위도 1° ≈ 111.2km — 경로 점 문턱(4m) 경계를 피하려고 이동은 5m 이상으로 잡는다. */
const M_PER_DEG = 111_195;

function cell<T>(current: T) {
  return { current };
}

function setup(initialPath: LatLng[] = []) {
  let path = initialPath;
  const runtime = {
    status: cell<WorkoutStatus>("running"),
    sessionOwnerUid: cell<string | null>("runner"),
    vehicleState: cell<VehicleDetectState>(initialVehicleDetectState()),
    lastRawPosition: cell<LatLng | null>(null),
    lastPositionTime: cell<number | null>(null),
    lastPathPoint: cell<LatLng | null>(initialPath.at(-1) ?? null),
    lastAppendWallMs: cell<number | null>(null),
    lastGpsFixAt: cell<number | null>(null),
    distanceAccum: cell(0),
    runStarted: cell<number | null>(START_MS),
    pausedAccum: cell(0),
    idleAnchor: cell<IdleAnchor | null>({ timeMs: START_MS, distanceM: 0 }),
    reanchorNext: cell(false),
  };
  const append = createWorkoutPositionTracker({
    runtime,
    isCurrentSessionOwner: () => true,
    autoPauseIfIdle: () => false,
    pauseLiveRun: vi.fn(),
    sendLivePing: vi.fn(),
    setGeoErrorState: vi.fn(),
    setPosition: vi.fn(),
    setVehicleTier: vi.fn(),
    setPath: (update) => {
      path = typeof update === "function" ? update(path) : update;
    },
    setDistanceM: vi.fn(),
  });
  /** 1초 뒤 위도 lat의 좌표를 정확도 5m·속도 speed(m/s)로 받는다. */
  const fixAt = (lat: number, speed: number) => {
    vi.setSystemTime(Date.now() + 1_000);
    append({ latitude: lat, longitude: 127, accuracy: 5, speed } satisfies GeoCoords);
  };
  return { runtime, fixAt, path: () => path };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("live distance uses the path credit rule", () => {
  it("credits ordinary running segments in full, without a break", () => {
    const { runtime, fixAt, path } = setup();
    let lat = 37.5;
    for (let i = 0; i < 5; i++) {
      fixAt(lat, 3);
      lat += 5 / M_PER_DEG;
    }
    expect(path()).toHaveLength(5);
    expect(path().some((p) => p.breakBefore)).toBe(false);
    expect(runtime.distanceAccum.current).toBeCloseTo(20, 0);
    expect(runtime.distanceAccum.current).toBe(creditedPathDistanceMeters(path()));
  });

  it("does not credit a >120m jump between consecutive fixes and marks it as a break", () => {
    const { runtime, fixAt, path } = setup();
    fixAt(37.5, 3);
    fixAt(37.5 + 10 / M_PER_DEG, 3);
    const before = runtime.distanceAccum.current;
    // 위치가 끊겼다가 2km 떨어진 곳에서 다시 온다(재정박 신호 없이).
    fixAt(37.5 + 2_010 / M_PER_DEG, 3.3);
    expect(runtime.distanceAccum.current).toBe(before);
    expect(path().at(-1)).toMatchObject({ breakBefore: true });
    // 공백 뒤의 이동은 다시 더한다.
    fixAt(37.5 + 2_015 / M_PER_DEG, 3);
    expect(runtime.distanceAccum.current).toBeCloseTo(before + 5, 0);
    expect(runtime.distanceAccum.current).toBe(creditedPathDistanceMeters(path()));
  });

  it("still credits a 100m segment (below the gap threshold)", () => {
    const { runtime, fixAt, path } = setup();
    fixAt(37.5, 3);
    fixAt(37.5 + 100 / M_PER_DEG, 3);
    expect(path().at(-1)?.breakBefore).toBeUndefined();
    expect(runtime.distanceAccum.current).toBeCloseTo(100, 0);
  });

  it("keeps anti-cheat blocked points on the path as breaks so path metrics skip them too", () => {
    const { runtime, fixAt, path } = setup();
    fixAt(37.5, 3);
    fixAt(37.5 + 5 / M_PER_DEG, 3);
    const before = runtime.distanceAccum.current;
    // 5.8m/s 초과 — 아직 suspect 확정 전이지만 거리는 막는다(경로 점은 남는다).
    fixAt(37.5 + 13 / M_PER_DEG, 6.2);
    expect(runtime.vehicleState.current.tier).toBe("normal");
    expect(runtime.distanceAccum.current).toBe(before);
    expect(path().at(-1)).toMatchObject({ breakBefore: true });
    // 정상 속도로 돌아온 다음 점은 차단 점에서부터 센다(종전 라이브 규칙과 같다).
    fixAt(37.5 + 18 / M_PER_DEG, 3);
    expect(path().at(-1)?.breakBefore).toBeUndefined();
    expect(runtime.distanceAccum.current).toBeCloseTo(before + 5, 0);
    expect(runtime.distanceAccum.current).toBe(creditedPathDistanceMeters(path()));
  });

  it("keeps a reanchored point at zero distance, as before", () => {
    const { runtime, fixAt, path } = setup();
    fixAt(37.5, 3);
    fixAt(37.5 + 5 / M_PER_DEG, 3);
    const before = runtime.distanceAccum.current;
    runtime.reanchorNext.current = true;
    fixAt(37.5 + 60 / M_PER_DEG, 3);
    expect(runtime.distanceAccum.current).toBe(before);
    expect(path().at(-1)).toMatchObject({ breakBefore: true });
    expect(runtime.reanchorNext.current).toBe(false);
  });

  it("does not mark the first point of an empty path", () => {
    const { runtime, fixAt, path } = setup();
    fixAt(37.5, 7);
    expect(path()).toHaveLength(1);
    expect(path()[0].breakBefore).toBeUndefined();
    expect(runtime.distanceAccum.current).toBe(0);
  });

  it("matches km splits and ghost replay on a run with spikes and a tracking gap", () => {
    const seed: LatLng = { lat: 37.5, lng: 127, t: 0 };
    const { runtime, fixAt, path } = setup([seed]);
    let lat = seed.lat;
    for (let i = 1; i <= 900; i++) {
      // 3m/s 러닝 사이에 속도 튐(거리 차단)과 300m 추적 공백을 섞는다.
      const spike = i % 97 === 0;
      const gap = i === 450;
      lat += (gap ? 300 : spike ? 8 : 3) / M_PER_DEG;
      fixAt(lat, spike ? 6.2 : 3);
    }
    const points = path();
    const live = runtime.distanceAccum.current;
    expect(points.filter((p) => p.breakBefore).length).toBeGreaterThanOrEqual(10);
    expect(live).toBe(creditedPathDistanceMeters(points));
    // 원거리(모든 점을 잇는 직선 합)보다 300m 공백과 차단 구간만큼 짧다.
    let raw = 0;
    for (let i = 1; i < points.length; i++) raw += haversineMeters(points[i - 1], points[i]);
    expect(raw - live).toBeGreaterThan(300);

    const splits = computeKmSplits(points);
    const splitTotal = splits.reduce((sum, split) => sum + split.distanceM, 0);
    expect(Math.abs(splitTotal - live)).toBeLessThan(1);
    expect(ghostDistanceAtElapsed(points, Number.MAX_SAFE_INTEGER)).toBe(live);
  });
});
