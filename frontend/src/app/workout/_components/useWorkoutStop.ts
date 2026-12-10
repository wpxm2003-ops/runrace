"use client";

import { useCallback, type MutableRefObject } from "react";
import type { User } from "firebase/auth";
import { useConfirm } from "@/app/_components/ConfirmProvider";
import type { GhostSelection } from "@/app/workout/_components/GhostPicker";
import { buildNsmLog } from "@/app/workout/workoutNsmLog";
import type { TrainingPlan } from "@/lib/api/types";
import { computeGhostRaceResult } from "@/lib/ghostRace";
import type { Translations } from "@/lib/i18n/translations";
import type { NsmSession } from "@/lib/nsm";
import { isGhostLoss, previewGhostLossStreak, recordGhostLossStreak, shouldShowNsmCta } from "@/lib/nsmCta";
import { clearNsmProgress } from "@/lib/nsmSessionProgress";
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
  nsmToday: NsmSession | null;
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
  nsmToday,
  saveSnapshot,
  currentUserUidRef,
  setSaveError,
}: Props) {
  const confirm = useConfirm();

  return useCallback(async () => {
    if (!user) return;
    const ownerUid = user.uid;

    if (session.distanceM < 1) {
      const confirmed = await confirm({
        title: t.workout_save_empty_title,
        message: t.workout_save_empty_message,
        confirmLabel: t.save,
        cancelLabel: t.cancel,
      });
      if (currentUserUidRef.current !== ownerUid) return;
      if (!confirmed) {
        session.stop(ownerUid);
        session.discardLiveRun(ownerUid);
        setSaveError(null);
        clearGhost();
        return;
      }
    }

    const prepared: { pending?: PendingWorkoutSave } = {};
    const snapshot = session.stop(ownerUid, (finished) => {
      if (finished.path.length === 0) return true;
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
        nsmLog: buildNsmLog(nsmToday),
      };
      // 기기에 못 쓰면 메모리 사본으로 이어 간다 — 여기서 종료를 막으면 다시 눌러도 같은 이유로
      // 실패해 운동을 끝낼 수 없다. 서버 저장까지 실패했을 때 useWorkoutSave가 경고한다.
      savePendingWorkoutSave(pending);
      prepared.pending = pending;
      return true;
    });
    if (!snapshot) return;
    clearNsmProgress();
    clearGhost();
    const pending = prepared.pending;
    if (!pending) {
      session.discardLiveRun(ownerUid);
      setSaveError(t.workout_no_route);
      return;
    }
    if (ghost && pending.ghostResult) recordGhostLossStreak(ghost.id, isGhostLoss(pending.ghostResult));
    await saveSnapshot(pending);
  }, [
    clearGhost,
    confirm,
    currentUserUidRef,
    ghost,
    nsmToday,
    saveSnapshot,
    session,
    setSaveError,
    t,
    trainingPlan,
    user,
  ]);
}
