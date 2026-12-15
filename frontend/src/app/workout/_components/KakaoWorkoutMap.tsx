"use client";

import { pathBoundsKey, splitPathAtGaps, type LatLng } from "@/lib/workoutTrack";
import { ghostPositionAtElapsed, ghostTrailAtElapsed } from "@/lib/ghostRace";
import { explorationCellBounds, EXPLORATION_COLORS } from "@/lib/explorationCells";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Map, Polyline, Rectangle, CustomOverlayMap, useKakaoLoader } from "react-kakao-maps-sdk";
import type { WorkoutMapProps } from "./WorkoutMap";

const DEFAULT_CENTER: LatLng = { lat: 37.5665, lng: 126.978 };

function fitPathBounds(map: kakao.maps.Map, path: LatLng[]) {
  if (path.length < 2) return;
  const bounds = new kakao.maps.LatLngBounds();
  path.forEach((p) => bounds.extend(new kakao.maps.LatLng(p.lat, p.lng)));
  map.setBounds(bounds, 36, 36, 36, 36);
}

function visibleExplorationCells(map: kakao.maps.Map, visits: NonNullable<WorkoutMapProps["exploration"]>["visits"]) {
  const bounds = map.getBounds();
  const sw = bounds.getSouthWest();
  const ne = bounds.getNorthEast();
  const south = Math.floor(sw.getLat() * 1000);
  const north = Math.floor(ne.getLat() * 1000);
  const west = Math.floor(sw.getLng() * 1000);
  const east = Math.floor(ne.getLng() * 1000);
  const keys: string[] = [];
  // At regional zoom levels, cells are smaller than useful tap/visual targets.
  if (map.getLevel() > 8) return keys;
  for (let row = south; row <= north; row++) {
    for (let col = west; col <= east; col++) {
      const key = `${row}:${col}`;
      if (visits[key]) keys.push(key);
    }
  }
  return keys;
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
  const boundsKey = pathBoundsKey(path);
  const [visibleCells, setVisibleCells] = useState<string[]>([]);
  const latestCells = useMemo(() => new Set(exploration?.latestNew), [exploration]);
  const syncExploration = useCallback((map: kakao.maps.Map) => {
    if (exploration) setVisibleCells(visibleExplorationCells(map, exploration.visits));
  }, [exploration]);

  useEffect(() => {
    if (mapRef.current) syncExploration(mapRef.current);
  }, [syncExploration]);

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
    if (!map || follow || path.length < 2) return;
    fitPathBounds(map, path);
    const id = window.requestAnimationFrame(() => fitPathBounds(map, path));
    const t1 = window.setTimeout(() => fitPathBounds(map, path), 100);
    const t2 = window.setTimeout(() => fitPathBounds(map, path), 400);
    return () => {
      window.cancelAnimationFrame(id);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [follow, path]);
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
        onIdle={exploration ? syncExploration : undefined}
        onCreate={onCreate}
      >
        {exploration && visibleCells.map((key) => {
          if (!exploration.visits[key]) return null;
          const [row, col] = key.split(":").map(Number);
          const latest = latestCells.has(key);
          const color = latest ? EXPLORATION_COLORS.latestNew : EXPLORATION_COLORS.visited;
          return (
            <Rectangle key={key} bounds={explorationCellBounds(row, col)} zIndex={1}
              fillColor={color} fillOpacity={latest ? 0.26 : 0.12}
              strokeColor={color} strokeOpacity={latest ? 1 : 0.8} strokeWeight={latest ? 2 : 1}
              strokeStyle={latest ? "solid" : "shortdash"} />
          );
        })}
        {solidLines.map((line, i) => (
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
        {gapLines.map((line, i) => (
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
        {position && (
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
