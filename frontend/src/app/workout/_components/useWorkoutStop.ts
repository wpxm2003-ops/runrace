"use client";

import { useCallback, useState, type MutableRefObject } from "react";
import type { User } from "firebase/auth";
import type { GhostSelection } from "@/app/workout/_components/GhostPicker";
import { buildNsmLog } from "@/app/workout/workoutNsmLog";
import type { TrainingPlan } from "@/lib/api/types";
import { computeGhostRaceResult } from "@/lib/ghostRace";
import type { Translations } from "@/lib/i18n/translations";
import { isGhostLoss, previewGhostLossStreak, recordGhostLossStreak, shouldShowNsmCta } from "@/lib/nsmCta";
import { savePendingWorkoutSave, type PendingWorkoutSave } from "@/lib/workoutPendingSave";
import type { WorkoutSessionValue } from "@/lib/WorkoutSessionProvider";
import type { useWorkoutSave } from "@/app/workout/_components/useWorkoutSave";

type SaveSnapshot = ReturnType<typeof useWorkoutSave>;

type Props = {
  user: User | null;
  session: WorkoutSessionValue;
  t: Translations;
  ghost: GhostSelection | null;
  clearGhost: () => void;
  trainingPlan: TrainingPlan | null | undefined;
  saveSnapshot: SaveSnapshot;
  currentUserUidRef: MutableRefObject<string | null>;
  setSaveError: (error: string | null) => void;
};

export function useWorkoutStop({
  user,
  session,
  t,
  ghost,
  clearGhost,
  trainingPlan,
  saveSnapshot,
  currentUserUidRef,
  setSaveError,
}: Props) {
  const [decision, setDecision] = useState<{ ownerUid: string; workoutId: string; canSave: boolean } | null>(null);
  const currentDecision = decision?.ownerUid === user?.uid && decision?.workoutId === session.clientWorkoutId
    ? decision : null;

  const finish = useCallback(async (discard: boolean) => {
    if (!user || session.clientWorkoutId == null) return;
    const ownerUid = user.uid;
    const workoutId = session.clientWorkoutId;
    if (currentUserUidRef.current !== ownerUid) return;
    const isSameWorkout = (id: string) => id === workoutId;
    if (discard) {
      const discarded = session.stop(ownerUid, (finished) => isSameWorkout(finished.clientWorkoutId));
      if (!discarded) return;
      session.discardLiveRun(ownerUid);
      setSaveError(null);
      clearGhost();
      return;
    }

    const prepared: { pending?: PendingWorkoutSave } = {};
    const snapshot = session.stop(ownerUid, (finished, nsmWorkout) => {
      if (!isSameWorkout(finished.clientWorkoutId)) return false;
      if (finished.path.length === 0) {
        setSaveError(t.workout_no_route);
        return false;
      }
      const ghostResult = ghost ? computeGhostRaceResult(finished.path, ghost.path) : null;
      const showNsmCta = ghost != null && ghostResult != null && shouldShowNsmCta({
        hasPlan: trainingPlan !== null,
        result: ghostResult,
        lossStreak: previewGhostLossStreak(ghost.id, isGhostLoss(ghostResult)),
      });
      const pending = {
        ownerUid,
        snapshot: finished,
        ghostWorkoutId: ghostResult ? ghost?.id ?? null : null,
        ghostResult,
        ghostLabel: ghost?.label ?? null,
        showNsmCta,
        nsmLog: buildNsmLog(nsmWorkout),
      };
      // 기기에 못 쓰면 메모리 사본으로 이어 간다 — 여기서 종료를 막으면 다시 눌러도 같은 이유로
      // 실패해 운동을 끝낼 수 없다. 서버 저장까지 실패했을 때 useWorkoutSave가 경고한다.
      savePendingWorkoutSave(pending);
      prepared.pending = pending;
      return true;
    });
    if (!snapshot) return;
    clearGhost();
    const pending = prepared.pending;
    if (!pending) return;
    if (ghost && pending.ghostResult) recordGhostLossStreak(ghost.id, isGhostLoss(pending.ghostResult));
    await saveSnapshot(pending);
  }, [
    clearGhost,
    currentUserUidRef,
    ghost,
    saveSnapshot,
    session,
    setSaveError,
    t,
    trainingPlan,
    user,
  ]);

  function requestStop() {
    if (!user || session.clientWorkoutId == null || currentDecision) return;
    if (session.path.length === 0 || Math.round(session.distanceM) === 0) {
      setDecision({ ownerUid: user.uid, workoutId: session.clientWorkoutId, canSave: session.path.length > 0 });
      return;
    }
    void finish(false);
  }

  function resolveStop(action: "keep" | "save" | "discard") {
    if (!currentDecision) return;
    setDecision(null);
    if (action === "discard" || (action === "save" && currentDecision.canSave)) {
      void finish(action === "discard");
    }
  }

  return { decision: currentDecision, requestStop, resolveStop };
}
