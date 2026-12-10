import { NSM_BAND_CONFIG, thresholdFromRace, weeklyPlan, type NsmSession, type NsmVolumeBand } from "@/lib/nsm";

/**
 * NSM 가이드 글의 숫자(페이스 표·주간 예시·FAQ 예시)는 NSM 코치와 같은 함수로 빌드 때 계산한다.
 * 오프셋·렙 수·휴식을 nsm.ts에서 바꾸면 글도 함께 바뀌어, 계산기와 글이 서로 다른 숫자를 말하지 않는다.
 */

/** 예시에 쓰는 대표 기록 — 10K 50:00. */
export const EXAMPLE_RACE = { distanceM: 10_000, timeSec: 50 * 60 };

/** 주간 예시: 주 4~5시간(밴드 2), Sub-T 화·목. NSM 코치에서 그대로 고를 수 있는 조합이다. */
export const EXAMPLE_BAND: NsmVolumeBand = 2;
export const EXAMPLE_SUBT_DAYS = [1, 3];

/** 하프 거리 — NSM 코치 거리 버튼(trainingUtils.DISTANCES)과 같은 값. */
const HALF_M = 21_097;

export type PaceChartGroup = { key: "5k" | "10k" | "half"; distanceM: number; timesSec: number[] };

export const PACE_CHART: PaceChartGroup[] = [
  { key: "5k", distanceM: 5_000, timesSec: [18, 20, 22, 24, 26, 28, 30, 33].map((m) => m * 60) },
  { key: "10k", distanceM: 10_000, timesSec: [38, 42, 45, 48, 52, 56, 60, 65].map((m) => m * 60) },
  { key: "half", distanceM: HALF_M, timesSec: [85, 95, 105, 115, 125, 135].map((m) => m * 60) },
];

export type SubTPaces = {
  threshold: number;
  short: NsmSession;
  medium: NsmSession;
  long: NsmSession;
};

/** 기록 → 역치와 세 가지 Sub-T 세션(3·6·10분 렙). 세 세션이 모두 나오도록 Sub-T 요일 3개로 만든다. */
export function subTPaces(distanceM: number, timeSec: number): SubTPaces {
  const threshold = thresholdFromRace(distanceM, timeSec);
  const week = weeklyPlan(threshold, [0, 2, 4], 4);
  return { threshold, short: week[0], medium: week[2], long: week[4] };
}

/** Sub-T 세션 종류별 렙 길이(분)·역치 대비 오프셋(초/km)·휴식 범위(초, 볼륨 밴드 전체). */
export type SubTKindSummary = { minutes: number; offsetSec: number; restMinSec: number; restMaxSec: number };

export function subTKindSummaries(): SubTKindSummary[] {
  const bands = Object.keys(NSM_BAND_CONFIG).map(Number) as NsmVolumeBand[];
  const threshold = 300;
  const weeks = bands.map((band) => weeklyPlan(threshold, [0, 2, 4], band));
  return [0, 2, 4].map((day) => {
    const sessions = weeks.map((week) => week[day]);
    const rests = sessions.map((s) => s.restSec ?? 0);
    return {
      minutes: sessions[0].repAmount ?? 0,
      offsetSec: (sessions[0].targetPaceSec ?? threshold) - threshold,
      restMinSec: Math.min(...rests),
      restMaxSec: Math.max(...rests),
    };
  });
}

/** 기록 표기 — 1시간 미만은 m:ss, 이상은 h:mm:ss. */
export function formatRaceTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  const mmss = `${String(m).padStart(h > 0 ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`;
  return h > 0 ? `${h}:${mmss}` : mmss;
}
