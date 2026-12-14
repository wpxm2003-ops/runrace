import { describe, expect, it } from "vitest";
import {
  buildReplay, compareReplayCourses, replayFrame,
} from "@/lib/workoutInsights";
import type { LatLng } from "@/lib/workoutSessionModels";

const route = (count = 128, dt = 5000, lat = 0.12555, lng = -137.22255): LatLng[] =>
  Array.from({ length: count }, (_, i) => ({ lat: lat + 0.00017 * i, lng, t: i * dt }));

describe("local replay", () => {
  it("compares actual active times on the same route and interpolates one shared playback clock", () => {
    const current = buildReplay(route());
    const previous = buildReplay(route(128, 6000));
    expect(compareReplayCourses(current, previous)).toBe("match");
    expect(replayFrame(current, 3500)!.meters).toBeGreaterThan(replayFrame(previous, 3500)!.meters);
    expect(replayFrame(current, 0)!.meters).toBe(0);
    expect(replayFrame(current, 1e8)!.meters).toBe(current.at(-1)![3]);
  });

  it("rejects a different route, reverse route, short path and direction-ambiguous out-and-back", () => {
    const forward = route();
    const current = buildReplay(forward);
    const reverse = buildReplay(forward.toReversed().map((p, i) => ({ ...p, t: i * 5000 })));
    expect(compareReplayCourses(current, reverse)).toBe("reverse");
    expect(compareReplayCourses(current, buildReplay(route(128, 5000, 0.12555, -137.19)))).toBe("different");
    expect(compareReplayCourses(current, buildReplay(route(5)))).toBe("insufficient");
    const symmetric = buildReplay([...forward, ...forward.toReversed().slice(1)].map((p, i) => ({ ...p, t: i * 5000 })));
    expect(compareReplayCourses(symmetric, symmetric)).toBe("insufficient");
  });

  it("handles empty/legacy input, timing faults, and jumps without generating movement", () => {
    expect(buildReplay([])).toEqual([]);
    expect(buildReplay(route().map(({ lat, lng }) => ({ lat, lng })))).toEqual([]);
    const path = route();
    path.splice(8, 0, { ...path[8], lng: 99, t: path[7].t });
    path[40] = { ...path[40], lat: 16 };
    const current = buildReplay(path);
    expect(replayFrame(current, 37_000)).toBeNull();
    expect(replayFrame(current, 192_000)).toBeNull();
    expect(current.at(-1)![3]).toBeLessThan(buildReplay(route()).at(-1)![3]);
    expect(compareReplayCourses(current, buildReplay(route()))).toBe("insufficient");
  });

  it("keeps a long trace bounded and preserves an actual pause across the date line", () => {
    const long = route(12_000);
    long[1500] = { ...long[1499], t: long[1500].t, breakBefore: true };
    const compact = buildReplay(long, 640);
    expect(compact.length).toBeLessThanOrEqual(640);
    expect(compact.some((p) => p[4] === 1)).toBe(true);
    expect(compact.at(-1)![2]).toBe(long.at(-1)!.t);
    const crossing = buildReplay([{ lat: 0, lng: 179.9998, t: 0 }, { lat: 0, lng: -179.9998, t: 5000 }]);
    expect(Math.abs(replayFrame(crossing, 2500)!.position.lng)).toBeCloseTo(180, 5);
  });
});
