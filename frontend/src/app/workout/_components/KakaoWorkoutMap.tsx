"use client";

import { pathBoundsKey, splitPathAtGaps, type LatLng } from "@/lib/workoutTrack";
import { ghostPositionAtElapsed, ghostTrailAtElapsed } from "@/lib/ghostRace";
import { STREET_COLORS } from "@/lib/explorationStreets";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { Map, Polyline, CustomOverlayMap, useKakaoLoader } from "react-kakao-maps-sdk";
import type { WorkoutMapProps } from "./WorkoutMap";

const DEFAULT_CENTER: LatLng = { lat: 37.5665, lng: 126.978 };

function fitPathBounds(map: kakao.maps.Map, path: LatLng[]) {
  if (path.length < 2) return;
  const bounds = new kakao.maps.LatLngBounds();
  path.forEach((p) => bounds.extend(new kakao.maps.LatLng(p.lat, p.lng)));
  map.setBounds(bounds, 36, 36, 36, 36);
}

export default function KakaoWorkoutMap({
  path,
  position,
  follow,
  ghostPath,
  ghostElapsedMs = 0,
  exploration,
}: WorkoutMapProps) {
  const [loading, error] = useKakaoLoader({
    appkey: process.env.NEXT_PUBLIC_KAKAO_MAP_APP_KEY ?? "",
  });

  const mapRef = useRef<kakao.maps.Map | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const center = position ?? path[0] ?? DEFAULT_CENTER;
  const viewportPath = exploration?.focusPath ?? path;
  const boundsKey = pathBoundsKey(viewportPath);
  const { solidLines, gapLines } = useMemo(() => splitPathAtGaps(path), [path]);

  // 유령 — 전체 경로를 연한 점선으로 미리 깔아 어디로 달릴지 보여주고,
  // 지나온 구간은 진한 실선 트레일로 채워 진행이 쭉 이어져 보이게 한다.
  const hasGhost = !!ghostPath && ghostPath.length > 0;
  const ghostTrail = useMemo(
    () => (hasGhost ? ghostTrailAtElapsed(ghostPath!, ghostElapsedMs) : []),
    [hasGhost, ghostPath, ghostElapsedMs],
  );
  const ghostPosition = useMemo(
    () => (hasGhost ? ghostPositionAtElapsed(ghostPath!, ghostElapsedMs) : null),
    [hasGhost, ghostPath, ghostElapsedMs],
  );

  const scheduleFitBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map || follow || viewportPath.length < 2) return;
    fitPathBounds(map, viewportPath);
    const id = window.requestAnimationFrame(() => fitPathBounds(map, viewportPath));
    const t1 = window.setTimeout(() => fitPathBounds(map, viewportPath), 100);
    const t2 = window.setTimeout(() => fitPathBounds(map, viewportPath), 400);
    return () => {
      window.cancelAnimationFrame(id);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [follow, viewportPath]);
  const onCreate = useCallback((map: kakao.maps.Map) => {
    mapRef.current = map;
    scheduleFitBounds();
  }, [scheduleFitBounds]);

  // follow 모드: 현재 위치로 카메라 이동
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !position || loading) return;
    if (follow) {
      map.panTo(new kakao.maps.LatLng(position.lat, position.lng));
    }
  }, [position, follow, loading]);

  // follow=false: 경로 전체가 보이도록 fitBounds (기록·상세 보기)
  useEffect(() => {
    if (loading || follow || path.length < 2) return;
    return scheduleFitBounds();
  }, [boundsKey, follow, loading, path.length, scheduleFitBounds]);

  // 카드 레이아웃 확정 후에도 전체 경로가 보이도록 재조정
  useEffect(() => {
    if (follow || path.length < 2) return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => scheduleFitBounds());
    ro.observe(el);
    return () => ro.disconnect();
  }, [boundsKey, follow, path.length, scheduleFitBounds]);

  if (loading || error) {
    return <div className="absolute inset-0 z-0 bg-zinc-100" />;
  }

  return (
    <div ref={containerRef} className="absolute inset-0 z-0">
      <Map
        center={{ lat: center.lat, lng: center.lng }}
        level={follow ? 3 : undefined}
        className="h-full w-full"
        style={{ height: "100%", width: "100%" }}

        onCreate={onCreate}
      >
        {exploration && (
          <>
            {[
              { path: exploration.network, color: STREET_COLORS.previous, opacity: exploration.cumulative ? .9 : .22, width: 4 },
              { path: exploration.previous, color: STREET_COLORS.previous, opacity: 1, width: 5 },
              { path: exploration.discovered, color: STREET_COLORS.discovered, opacity: 1, width: 6 },
            ].map(({ path: lines, color, opacity, width }, index) => lines.length > 0 && (
              <StreetLines key={index} lines={lines} color={color} opacity={opacity} width={width} />
            ))}
            {exploration.bubble && (
              <CustomOverlayMap position={exploration.bubble.point} yAnchor={1.17} zIndex={10}>
                <span className="street-map-bubble">{exploration.bubble.label}</span>
              </CustomOverlayMap>
            )}
          </>
        )}
        {!exploration && solidLines.map((line, i) => (
          <Polyline
            key={`s${i}`}
            path={line.map((p) => ({ lat: p.lat, lng: p.lng }))}
            strokeWeight={5}
            strokeColor="#18181b"
            strokeOpacity={0.9}
            strokeStyle="solid"
            zIndex={exploration ? 2 : undefined}
          />
        ))}
        {!exploration && gapLines.map((line, i) => (
          <Polyline
            key={`g${i}`}
            path={line.map((p) => ({ lat: p.lat, lng: p.lng }))}
            strokeWeight={3}
            strokeColor="#a1a1aa"
            strokeOpacity={0.8}
            strokeStyle="shortdot"
            zIndex={exploration ? 2 : undefined}
          />
        ))}
        {hasGhost && ghostPath!.length >= 2 && (
          <Polyline
            path={ghostPath!.map((p) => ({ lat: p.lat, lng: p.lng }))}
            strokeWeight={3}
            strokeColor="#8b5cf6"
            strokeOpacity={0.25}
            strokeStyle="shortdot"
          />
        )}
        {ghostTrail.length >= 2 && (
          <Polyline
            path={ghostTrail.map((p) => ({ lat: p.lat, lng: p.lng }))}
            strokeWeight={4}
            strokeColor="#8b5cf6"
            strokeOpacity={0.75}
            strokeStyle="solid"
          />
        )}
        {ghostPosition && (
          <CustomOverlayMap position={{ lat: ghostPosition.lat, lng: ghostPosition.lng }}>
            <div
              style={{
                width: 22,
                height: 22,
                borderRadius: "50%",
                backgroundColor: "rgba(139, 92, 246, 0.35)",
                border: "2px dashed #8b5cf6",
                transform: "translate(-50%, -50%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 11,
              }}
            >
              👻
            </div>
          </CustomOverlayMap>
        )}
        {position && !exploration && (
          <CustomOverlayMap position={{ lat: position.lat, lng: position.lng }}>
            <div
              style={{
                width: 16,
                height: 16,
                borderRadius: "50%",
                backgroundColor: "#3b82f6",
                border: "3px solid #18181b",
                transform: "translate(-50%, -50%)",
              }}
            />
          </CustomOverlayMap>
        )}
      </Map>
    </div>
  );
}

function StreetLines({ lines, color, opacity, width }: {
  lines: LatLng[][]; color: string; opacity: number; width: number;
}) {
  return (
    <>
      <Polyline path={lines} strokeWeight={width + 4} strokeColor={STREET_COLORS.casing} strokeOpacity={opacity} zIndex={2} />
      <Polyline path={lines} strokeWeight={width} strokeColor={color} strokeOpacity={opacity} zIndex={3} />
    </>
  );
}
