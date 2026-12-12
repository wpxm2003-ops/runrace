import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { startBackgroundWatch, type GeoCoords } from "./backgroundGeo";
import { waitForNativePermissions } from "./nativePermissions";
import type { GeoErrorState } from "./useWorkoutGpsWarmup";
import type { WorkoutRuntimeRef } from "./workoutSessionRuntime";

type StartWorkoutGpsWatchOptions = {
  ownerUid: string;
  watchSequence: MutableRefObject<number>;
  stopWatch: MutableRefObject<(() => void) | null>;
  runtimeRef: WorkoutRuntimeRef;
  isCurrentSessionOwner: (expectedUid?: string) => boolean;
  clearWatch: () => void;
  appendPosition: (coords: GeoCoords) => void;
  setGeoErrorState: Dispatch<SetStateAction<GeoErrorState | null>>;
  notification?: { title: string; message: string };
};

/** 권한 대기와 비동기 등록 경쟁까지 포함한 네이티브 GPS 워처 시작 수명주기. */
export function startWorkoutGpsWatch({
  ownerUid,
  watchSequence,
  stopWatch,
  runtimeRef,
  isCurrentSessionOwner,
  clearWatch,
  appendPosition,
  setGeoErrorState,
  notification,
}: StartWorkoutGpsWatchOptions): void {
  setGeoErrorState(null);
  clearWatch();
  runtimeRef.current.watchStartedAt = Date.now();
  const sequence = watchSequence.current;
  const isLiveWatch = () => watchSequence.current === sequence
    && runtimeRef.current.status === "running"
    && isCurrentSessionOwner(ownerUid);

  void waitForNativePermissions().then(() => {
    if (!isLiveWatch()) return;
    return startBackgroundWatch(
      (coords) => {
        if (!isLiveWatch()) return;
        setGeoErrorState(null);
        appendPosition(coords);
      },
      (code) => {
        if (isLiveWatch()) {
          runtimeRef.current.paceWindow = null;
          setGeoErrorState({ code });
        }
      },
      notification?.title ?? "운동 기록 중",
      notification?.message ?? "RunRace가 백그라운드에서 경로를 기록하고 있습니다.",
    )
      .then((stop) => {
        if (!isLiveWatch()) {
          stop();
          return;
        }
        stopWatch.current = stop;
      })
      .catch(() => {
        // 감시 시작 실패(플러그인 등록 오류 등) — 원문 대신 번역 문구로 보여 준다.
        if (isLiveWatch()) setGeoErrorState({ code: "unknown" });
      });
  });
}
