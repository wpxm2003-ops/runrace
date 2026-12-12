import type { IdleAnchor, LatLng, VehicleDetectState, WorkoutStatus } from "./workoutTrack";
import { initialVehicleDetectState } from "./workoutSessionMath";
import type { NsmWorkout } from "./nsmSessionProgress";

export type WorkoutPaceWindow = {
  baseSec: number;
  baseDist: number;
  fixAt: number;
  fixElapsedSec: number;
};

type Ref<T> = { current: T };

/**
 * 한 운동 세션의 가변 런타임. GPS 콜백·타이머·액션이 렌더를 기다리지 않고 읽고 쓰는 값이다.
 *
 * <p>세션을 비울 때(종료·계정 전환) {@link resetWorkoutRuntime}로 한꺼번에 초기값으로 되돌린다.
 * 새 필드는 여기와 {@link createWorkoutRuntime} 두 곳만 고치면 리셋·전달이 함께 따라온다.
 * 리셋돼서는 안 되는 값(워처 세대 토큰, 늦은 응답을 거르는 세대 토큰, 복원 시도 UID,
 * 인증 미러)은 일부러 이 묶음 밖의 ref로 둔다.
 */
export type WorkoutRuntime = {
  /** 렌더 상태의 즉시 사본 — setState가 반영되기 전에도 콜백·가드가 최신 상태를 본다. */
  status: WorkoutStatus;
  path: LatLng[];
  /** 시작 시 고정한 Firebase UID. 현재 인증 UID와 다르면 모든 액션·GPS 반영을 차단한다. */
  sessionOwnerUid: string | null;
  /** 시작부터 라이브 핑·최종 저장까지 유지하는 런 식별자. */
  clientWorkoutId: string | null;
  nsmWorkout: NsmWorkout | null;
  paceWindow: WorkoutPaceWindow | null;
  runStarted: number | null;
  pausedAccum: number;
  pauseStarted: number | null;
  autoPaused: boolean;
  /** 방치 자동 일시정지 기준점 — 마지막으로 충분한 전진(100m)이 확인된 시각·누적 거리. */
  idleAnchor: IdleAnchor | null;
  /** 공백 원인을 확인하는 동안 방치 판정을 미루는 시한(epoch ms). 0이면 미루지 않는다. */
  idleCheckDeferredUntil: number;
  vehicleState: VehicleDetectState;
  distanceAccum: number;
  /** 경로에 마지막으로 추가된 점 — 증분 거리 계산용(setState 업데이터 밖에서 유지). */
  lastPathPoint: LatLng | null;
  /**
   * 마지막 포인트가 기록된 벽시계 시각. 방치 일시정지의 소급 하한 — 이보다 과거로
   * 소급하면 재개 후 t(경과시간)가 이미 기록된 포인트보다 뒤로 돌아가(비내림차순 위반)
   * 서버가 저장을 거부한다.
   */
  lastAppendWallMs: number | null;
  lastRawPos: LatLng | null;
  lastPosTime: number | null;
  /**
   * 다음 GPS 포인트를 재정박(거리 0으로 추가)할지.
   * 일시정지·앱 종료 중 이동을 직선으로 이어 거리에 합산하는 것을 막는다.
   */
  reanchorNext: boolean;
  watchStartedAt: number | null;
  lastGpsFixAt: number | null;
  lastWatchRestartAt: number | null;
};

export type WorkoutRuntimeRef = Ref<WorkoutRuntime>;

/** 세션이 없을 때의 런타임 — 훅 첫 렌더와 리셋이 같은 값을 쓴다. */
export function createWorkoutRuntime(): WorkoutRuntime {
  return {
    status: "idle",
    path: [],
    sessionOwnerUid: null,
    clientWorkoutId: null,
    nsmWorkout: null,
    paceWindow: null,
    runStarted: null,
    pausedAccum: 0,
    pauseStarted: null,
    autoPaused: false,
    idleAnchor: null,
    idleCheckDeferredUntil: 0,
    vehicleState: initialVehicleDetectState(),
    distanceAccum: 0,
    lastPathPoint: null,
    lastAppendWallMs: null,
    lastRawPos: null,
    lastPosTime: null,
    reanchorNext: false,
    watchStartedAt: null,
    lastGpsFixAt: null,
    lastWatchRestartAt: null,
  };
}

/**
 * 저장소를 건드리지 않고 한 세션의 가변 런타임만 초기 상태로 되돌린다.
 * 객체를 바꿔 끼우지 않고 제자리에서 덮어써, 이 객체를 잡고 있는 콜백도 같은 값을 본다.
 */
export function resetWorkoutRuntime(runtime: WorkoutRuntime) {
  Object.assign(runtime, createWorkoutRuntime());
}

export function clearWorkoutWatch(watch: {
  watchSeq: Ref<number>;
  stopWatch: Ref<(() => void) | null>;
  runtimeRef: WorkoutRuntimeRef;
}) {
  watch.watchSeq.current++;
  watch.runtimeRef.current.watchStartedAt = null;
  watch.runtimeRef.current.paceWindow = null;
  watch.stopWatch.current?.();
  watch.stopWatch.current = null;
}
