import type { WorkoutExploration } from "@/lib/api/workouts";

export type ExplorationLayer = Pick<WorkoutExploration, "visits" | "latestNew">;

export const EXPLORATION_COLORS = { latestNew: "#047857", visited: "#475569" };

// Cell keys are floor(latitude * 1000):floor(longitude * 1000) on the server.
export function explorationCellBounds(row: number, col: number) {
  return {
    sw: { lat: row / 1000, lng: col / 1000 },
    ne: { lat: (row + 1) / 1000, lng: (col + 1) / 1000 },
  };
}
