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
    Polyline: ({ strokeColor, zIndex }: { strokeColor: string; zIndex: number }) =>
      <div data-testid="route" data-stroke={strokeColor} data-layer={zIndex} />,
    CustomOverlayMap: () => null,
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("Kakao reuses its map and camera for white-cased discovery and cumulative lines", () => {
  vi.useFakeTimers();
  vi.stubGlobal("kakao", { maps: {
    LatLng: class {},
    LatLngBounds: class { extend() {} },
  } });
  const path = [{ lat: 37.5001, lng: 127.0001 }, { lat: 37.5005, lng: 127.0005 }];
  const exploration = { network: [], previous: [path], discovered: [path], cumulative: false };
  const workout = { path, position: path[1], follow: false };
  const { rerender } = render(<KakaoWorkoutMap {...workout} />);
  act(() => { vi.runAllTimers(); });
  const fits = map.setBounds.mock.calls.length;
  expect(fits).toBeGreaterThan(0);

  rerender(<KakaoWorkoutMap {...workout} exploration={exploration} />);
  const colors = () => screen.getAllByTestId("route").map((line) => line.dataset.stroke);
  expect(colors()).toEqual(["#fff", "#414e7d", "#fff", "#ff5b16"]);
  rerender(<KakaoWorkoutMap {...workout} exploration={{ ...exploration, network: [path], previous: [], cumulative: true }} />);
  expect(colors()).toEqual(["#fff", "#414e7d", "#fff", "#ff5b16"]);
  rerender(<KakaoWorkoutMap {...workout} />);
  expect(colors()).toEqual(["#18181b"]);
  act(() => { vi.runAllTimers(); });
  expect(map.create).toHaveBeenCalledTimes(1);
  expect(map.setBounds).toHaveBeenCalledTimes(fits);
});
