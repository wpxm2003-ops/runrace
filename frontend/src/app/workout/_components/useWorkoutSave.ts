"use client";

import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { User } from "firebase/auth";
import { toast } from "sonner";
import { createWorkout } from "@/lib/api/workouts";
import { acknowledgeRunBadges, claimRunBadges, newBadgesForDisplay, type RunBadge } from "@/lib/api/personalRunning";
import { logNsmSession } from "@/lib/api/training";
import type { Achievement, PersonalBest } from "@/lib/api/types";
import { ApiError, apiErrorCode, isRetryableApiError, StaleAuthError } from "@/lib/api/apiError";
import { reportClientError } from "@/lib/api/errors";
import { computeBestSegments } from "@/lib/workoutTrack";
import { withRetry } from "@/lib/retry";
import { track, distanceBucket } from "@/lib/analytics";
import { normalizeGhostRaceResult, type GhostRaceResult } from "@/lib/ghostRace";
import {
  clearPendingWorkoutSave,
  isPendingWorkoutSaveMemoryOnly,
  savePendingWorkoutSave,
  type PendingWorkoutSave,
} from "@/lib/workoutPendingSave";
import { celebrationTone } from "@/lib/celebration";
import { achievementViews } from "@/lib/achievements";
import { trackWeeklyGoalAchieved } from "@/lib/weeklyGoal";
import { nativeNavigate } from "@/lib/nativeNav";
import { isFirstWorkoutSave, triggerPushPrompt } from "@/lib/pushPrompt";
import type { Translations } from "@/lib/i18n/translations";
import type { DistanceUnit } from "@/lib/units";

export type CelebrationState = {
  ownerUid: string;
  recordId: number; personalBest: PersonalBest | null; achievements: Achievement[];
  ghostResult: GhostRaceResult | null; ghostLabel: string | null; showNsmCta: boolean;
  personalRun: boolean;
  shortRun?: { distanceM: number; durationSec: number };
  earned?: RunBadge[];
};

type Props = {
  user: User | null; t: Translations; unit: DistanceUnit;
  currentUserUidRef: MutableRefObject<string | null>;
  setSaveError: Dispatch<SetStateAction<string | null>>;
  setSaving: Dispatch<SetStateAction<boolean>>;
  onPendingChange: (ownerUid: string) => void;
  setCelebration: Dispatch<SetStateAction<CelebrationState | null>>;
};

/** 운동 저장 요청을 서버가 거부한 응답 — 같은 기록을 다시 보내도 결과가 같다(검증 실패·요청 ID 재사용·너무 큰 경로). */
const REJECTED_WORKOUT_STATUSES = [400, 409, 413, 422];
/** NSM 기록 요청을 서버가 거부한 응답 — 그 사이 운동을 지웠으면 404. */
const REJECTED_NSM_STATUSES = [400, 403, 404, 409, 413, 422];

/** 요청 자체가 거부됐는지. 401·5xx·네트워크 오류는 다시 시도하면 될 수 있어 여기에 넣지 않는다. */
function isRejected(err: unknown, statuses: readonly number[]): boolean {
  return err instanceof ApiError && statuses.includes(err.status);
}

async function withSaveTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export function useWorkoutSave({ user, t, unit, currentUserUidRef, setSaveError, setSaving, onPendingChange, setCelebration }: Props) {
  const savingRef = useRef(false);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const saveSnapshot = useCallback(
    async (pending: PendingWorkoutSave) => {
      const { ownerUid, snapshot, ghostWorkoutId, ghostResult, ghostLabel, showNsmCta, nsmLog } = pending;
      // 종료 확인창·재시도 중 계정이 바뀌었으면 새 계정 토큰으로 이전 계정의 런을
      // 저장하지 않는다. 호출 시 캡처한 UID와 현재 Firebase 사용자가 모두 같아야 한다.
      if (!user || user.uid !== ownerUid || currentUserUidRef.current !== ownerUid || savingRef.current) return;
      savingRef.current = true;
      setSaveError(null);
      setSaving(true);
      let savedWorkout = pending.savedWorkout;
      try {
        if (!savedWorkout) {
          const bestSegments = computeBestSegments(snapshot.path);
          const persistedGhostResult = ghostResult ? normalizeGhostRaceResult(ghostResult) : null;
          savedWorkout = await withRetry(() => {
            if (currentUserUidRef.current !== ownerUid) throw new StaleAuthError();
            return withSaveTimeout(async (signal) => {
              const body = { ...snapshot, bestSegments, ghostWorkoutId, ghostResult: persistedGhostResult };
              try {
                return await createWorkout(body, user, signal);
              } catch (error) {
                // Older servers reject repeated coordinates even at zero meters.
                // Validation runs before the server writes anything, so reuse the same request ID.
                if (snapshot.distanceM !== 0 || snapshot.path.length < 2
                    || apiErrorCode(error) !== "path_all_same_point") throw error;
                return createWorkout({ ...body, path: snapshot.path.slice(0, 1) }, user, signal);
              }
            });
          }, 3, 3000, isRetryableApiError);
          // 이 쓰기가 막혀도 이전 대기열 항목은 남는다. 운동 API는 같은 clientWorkoutId를 멱등 처리한다.
          savePendingWorkoutSave({ ...pending, savedWorkout });
          const distanceKm = snapshot.distanceM / 1000;
          void track("running_end", {
            distance_km: Math.round(distanceKm * 100) / 100,
            duration_sec: snapshot.durationSec,
            pace: snapshot.avgPaceSecPerKm ?? 0,
            calories: snapshot.calories ?? 0,
          });
          void track("record_saved", { distance_bucket: distanceBucket(distanceKm) });
          trackWeeklyGoalAchieved(savedWorkout.achievements, "gps");
          if (ghostWorkoutId != null && ghostResult != null) {
            const deltaSec = Math.round(ghostResult.deltaMs / 1000);
            void track("ghost_race_completed", {
              result: deltaSec === 0 ? "tie" : deltaSec < 0 ? "win" : "loss",
              delta_sec: deltaSec,
              overlap_m: Math.round(ghostResult.overlapDistanceM),
            });
          }
        }
        const { id, personalBest, achievements = [] } = savedWorkout;
        let workoutRemoved = false;
        if (nsmLog) {
          if (currentUserUidRef.current !== ownerUid) return;
          try {
            await withSaveTimeout((signal) => logNsmSession({ ...nsmLog, workoutId: id }, user, signal));
          } catch (e) {
            // 운동은 이미 저장됐다 — 거부된 NSM 기록 때문에 대기열을 영구히 붙잡지 않는다.
            if (!isRejected(e, REJECTED_NSM_STATUSES)) throw e;
            workoutRemoved = apiErrorCode(e) === "workout_not_found";
            if (mountedRef.current && currentUserUidRef.current === ownerUid) {
              toast.error(t.workout_nsm_save_rejected);
            }
          }
        }
        // GPS snapshot uses the same integer meters and positive duration as DirectRunning on the server.
        const personalRun = !workoutRemoved && snapshot.durationSec > 0 && snapshot.distanceM >= 300;
        const earned = personalRun ? await withRetry(() => {
          if (currentUserUidRef.current !== ownerUid) throw new StaleAuthError();
          return withSaveTimeout((signal) => claimRunBadges(user, id, signal));
        }, 3, 1000, isRetryableApiError) : [];
        if (!mountedRef.current || currentUserUidRef.current !== ownerUid) return;
        clearPendingWorkoutSave(ownerUid, snapshot.clientWorkoutId);
        if (mountedRef.current && currentUserUidRef.current === ownerUid) {
          // 첫 운동 저장 — 알림 사전 설명은 기록 화면을 벗어난 뒤(축하 모달 이후) 뜬다.
          if (personalRun && (earned?.includes("FIRST_RUN") || isFirstWorkoutSave(achievements))) {
            triggerPushPrompt("first_workout");
          }
          // 보여줄 카드가 없으면 모달을 건너뛰고 바로 상세로 — 안 그러면 종료된 운동 화면에 갇힌다.
          const { show } = celebrationTone({
            achievementCount: achievementViews(achievements, t, unit).length,
            personalBest,
            ghostResult,
            ghostLabel,
          });
          if (workoutRemoved) {
            nativeNavigate("/records");
          } else if (show || snapshot.path.length >= 2 || personalRun || snapshot.distanceM < 300) {
            setCelebration({
              ownerUid,
              recordId: id,
              personalBest,
              achievements,
              ghostResult,
              ghostLabel,
              showNsmCta,
              personalRun,
              shortRun: personalRun ? undefined : { distanceM: snapshot.distanceM, durationSec: snapshot.durationSec },
              earned: earned?.length ? newBadgesForDisplay(ownerUid, earned) : [],
            });
            if (earned?.length) {
              void withRetry(() => withSaveTimeout((signal) => acknowledgeRunBadges(user, id, signal)),
                3, 1000, isRetryableApiError).catch(() => undefined);
            }
          } else {
            nativeNavigate(`/workouts/${id}`);
          }
        }
      } catch (e) {
        // 서버가 받지 않는 기록 — 재시도해도 같으니 원인을 오류 로그에 남기고, 사용자는 목록에서 지울 수 있다.
        const rejected = !savedWorkout && isRejected(e, REJECTED_WORKOUT_STATUSES);
        if (rejected) {
          void reportClientError({
            kind: "workout_save_rejected",
            message: apiErrorCode(e) ?? (e instanceof Error ? e.message : String(e)),
          });
        }
        if (mountedRef.current && currentUserUidRef.current === ownerUid) {
          setSaveError(
            savedWorkout && nsmLog ? t.workout_nsm_save_failed
              : rejected ? t.workout_save_rejected
                // 기기에도 사본이 없으면 앱을 닫는 순간 사라진다 — 닫기 전에 재시도하도록 알린다.
                : isPendingWorkoutSaveMemoryOnly(ownerUid, snapshot.clientWorkoutId) ? t.workout_local_save_failed
                  : t.workout_save_failed,
          );
        }
      } finally {
        savingRef.current = false;
        if (mountedRef.current) {
          onPendingChange(ownerUid);
          setSaving(false);
        }
      }
    },
    [
      user, t, unit, currentUserUidRef, setCelebration, onPendingChange,
      setSaveError, setSaving,
    ],
  );

  return saveSnapshot;
}
