// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { ReactNode } from "react";
import KakaoWorkoutMap from "@/app/workout/_components/KakaoWorkoutMap";

const map = vi.hoisted(() => {
  const point = (lat: number, lng: number) => ({ getLat: () => lat, getLng: () => lng });
  return {
    point,
    getBounds: vi.fn(() => ({
      getSouthWest: () => point(37.5, 127.0),
      getNorthEast: () => point(37.502, 127.002),
    })),
    getLevel: () => 4,
    setBounds: vi.fn(),
    onIdle: undefined as undefined | ((map: unknown) => void),
    create: vi.fn(),
  };
});

vi.mock("react-kakao-maps-sdk", async () => {
  const { useEffect } = await import("react");
  return {
    useKakaoLoader: () => [false, null],
    Map: ({ children, onCreate, onIdle }: {
      children: ReactNode; onCreate: (map: unknown) => void; onIdle?: (map: unknown) => void;
    }) => {
      useEffect(() => { map.create(); }, []);
      useEffect(() => { onCreate(map); }, [onCreate]);
      map.onIdle = onIdle;
      return <div>{children}</div>;
    },
    Rectangle: ({ strokeStyle, zIndex }: { strokeStyle: string; zIndex: number }) =>
      <div data-testid="cell" data-stroke={strokeStyle} data-layer={zIndex} />,
    Polyline: ({ zIndex }: { zIndex: number }) => <div data-testid="route" data-layer={zIndex} />,
    CustomOverlayMap: () => null,
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("Kakao paints only visible cells under the same workout route without resetting the camera", () => {
  vi.useFakeTimers();
  vi.stubGlobal("kakao", { maps: {
    LatLng: class {},
    LatLngBounds: class { extend() {} },
  } });
  const path = [{ lat: 37.5001, lng: 127.0001 }, { lat: 37.5005, lng: 127.0005 }];
  const exploration = {
    visits: { "37500:127000": 2, "37501:127001": 1, "37507:127007": 3 },
    latestNew: ["37501:127001"],
  };
  const workout = { path, position: path[1], follow: false };
  const { rerender } = render(<KakaoWorkoutMap {...workout} />);
  act(() => { vi.runAllTimers(); });
  const fits = map.setBounds.mock.calls.length;
  expect(fits).toBeGreaterThan(0);

  rerender(<KakaoWorkoutMap {...workout} exploration={exploration} />);
  expect(screen.getAllByTestId("cell").map((cell) => cell.dataset.stroke)).toEqual(["shortdash", "solid"]);
  expect(screen.getByTestId("route").dataset.layer).toBe("2");
  expect(screen.getAllByTestId("cell").every((cell) => cell.dataset.layer === "1")).toBe(true);

  map.getBounds.mockReturnValue({
    getSouthWest: () => map.point(37.507, 127.007),
    getNorthEast: () => map.point(37.508, 127.008),
  });
  act(() => { map.onIdle?.(map); });
  expect(screen.getByTestId("cell").dataset.stroke).toBe("shortdash");
  rerender(<KakaoWorkoutMap {...workout} />);
  expect(screen.queryByTestId("cell")).toBeNull();
  act(() => { vi.runAllTimers(); });
  expect(map.create).toHaveBeenCalledTimes(1);
  expect(map.setBounds).toHaveBeenCalledTimes(fits);
});
