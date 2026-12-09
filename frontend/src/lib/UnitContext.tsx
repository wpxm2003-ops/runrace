"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { localText } from "./safeStorage";
import type { DistanceUnit } from "./units";
import type { UnitSource } from "./unitSync";

const unitStore = localText("runrace_unit");

/** 단위는 언어와 별개 선호값. 저장된 값이 없으면 지역으로만 추측(미국=마일), 그 외 km. */
function getInitialUnit(): { unit: DistanceUnit; source: UnitSource } {
  const stored = unitStore.get();
  if (stored === "km" || stored === "mi") return { unit: stored, source: "stored" };
  const region = navigator.language.split("-")[1]?.toUpperCase();
  return { unit: region === "US" ? "mi" : "km", source: "guessed" };
}

type UnitContextValue = {
  unit: DistanceUnit;
  /** 아직 기기 값을 읽기 전(첫 렌더)이면 null. */
  unitSource: UnitSource | null;
  setUnit: (next: DistanceUnit) => void;
  /** 로그인 계정의 단위를 따른다 — 이 기기에서 직접 고른 값이 아닐 때만(저장하지 않는다). */
  adoptAccountUnit: (next: DistanceUnit) => void;
};

const UnitContext = createContext<UnitContextValue | null>(null);

export function UnitProvider({ children }: { children: ReactNode }) {
  const [unit, setUnitState] = useState<DistanceUnit>("km");
  const [unitSource, setUnitSource] = useState<UnitSource | null>(null);

  useEffect(() => {
    const initial = getInitialUnit();
    setUnitState(initial.unit);
    setUnitSource(initial.source);
  }, []);

  const setUnit = useCallback((next: DistanceUnit) => {
    unitStore.set(next);
    setUnitState(next);
    setUnitSource("stored");
  }, []);

  const adoptAccountUnit = useCallback(
    (next: DistanceUnit) => {
      if (unitSource === null || unitSource === "stored") return;
      setUnitState(next);
      setUnitSource("account");
    },
    [unitSource],
  );

  return (
    <UnitContext.Provider value={{ unit, unitSource, setUnit, adoptAccountUnit }}>
      {children}
    </UnitContext.Provider>
  );
}

export function useUnit() {
  const ctx = useContext(UnitContext);
  if (!ctx) throw new Error("useUnit must be used within UnitProvider");
  return ctx;
}
