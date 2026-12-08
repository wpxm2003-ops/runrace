"use client";

import { useEffect, useRef, useState } from "react";
import type { RacePhaseFilterValue } from "@/app/_components/RacePhaseFilter";
import { loadPageState, savePageState, usePageScrollRestore } from "@/lib/pageStateStore";

/** 뒤로가기 시 복원할 최대 페이지 수 — 과도한 API 부하 방지. */
const MAX_RESTORE_SIZE = 5;

/** 이전 방문 때 보던 탭(예정·진행중 / 종료)을 복원한 초기값. */
export function useRestoredRacePhase(storeKey: string) {
  return useState<RacePhaseFilterValue>(() => {
    const saved = loadPageState(storeKey).phase;
    return saved === "active" || saved === "ended" ? saved : "active";
  });
}

type InfiniteListLike = {
  size: number;
  setSize: (size: number) => unknown;
  data?: { items: unknown[] }[];
};

/**
 * 레이스 탭 목록의 페이지 수·스크롤 복원과 상태 저장 — 상세에 다녀와도 보던 위치를 유지한다.
 * 탭 전환 핸들러를 돌려준다(탭 전환은 새 컨텍스트라 size를 1로 리셋해 저장).
 */
export function useRacePhaseListRestore(
  storeKey: string,
  phase: RacePhaseFilterValue,
  setPhase: (phase: RacePhaseFilterValue) => void,
  result: InfiniteListLike,
) {
  const { size, setSize, data: pages } = result;
  const itemCount = pages ? pages.flatMap((p) => p.items).length : 0;

  usePageScrollRestore(storeKey, itemCount);

  // 페이지 수 복원: 마운트 시 1회
  const sizeRestored = useRef(false);
  useEffect(() => {
    if (sizeRestored.current) return;
    sizeRestored.current = true;
    const saved = Math.min(loadPageState(storeKey).size ?? 1, MAX_RESTORE_SIZE);
    if (saved > 1) void setSize(saved);
  }, [storeKey, setSize]);

  useEffect(() => {
    savePageState(storeKey, { phase, size });
  }, [storeKey, phase, size]);

  return function changePhase(next: RacePhaseFilterValue) {
    setPhase(next);
    void setSize(1);
    savePageState(storeKey, { phase: next, size: 1 });
  };
}
