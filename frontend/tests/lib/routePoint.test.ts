import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { hasRouteTime, validRouteCoordinates } from "@/lib/routePoint";

it("matches the shared coordinate and elapsed millisecond cases", () => {
  const cases = readFileSync(new URL("../../../scripts/tests/fixtures/route-points.tsv", import.meta.url), "utf8");
  for (const row of cases.trim().split(/\r?\n/).slice(1)) {
    const [lat, lng, t, coordinatesValid, timeValid] = row.split("\t");
    const point = { lat: Number(lat), lng: Number(lng), t: Number(t) };
    expect(validRouteCoordinates(point), row).toBe(coordinatesValid === "true");
    expect(hasRouteTime(point), row).toBe(timeValid === "true");
  }
});
