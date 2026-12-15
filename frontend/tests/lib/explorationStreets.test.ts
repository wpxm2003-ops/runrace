import { expect, test } from "vitest";
import { explorationFocusPath } from "@/lib/explorationStreets";

test("an isolated GPS jump does not determine the exploration viewport", () => {
  const usable = [{ lat: 37.5, lng: 127 }, { lat: 37.502, lng: 127.002 }];
  expect(explorationFocusPath([...usable, { lat: 38, lng: 128 }], usable)).toBe(usable);
  expect(explorationFocusPath([...usable, { lat: 37.50202, lng: 127.00201 }], usable)).toBeUndefined();
});

test("a valid route across the date line keeps the existing viewport", () => {
  const raw = [{ lat: 8, lng: 179.9997 }, { lat: 8, lng: -179.9997 }];
  const usable = [{ lat: 8, lng: 179.9997 }, { lat: 8, lng: 180.0003 }];
  expect(explorationFocusPath(raw, usable)).toBeUndefined();
});
