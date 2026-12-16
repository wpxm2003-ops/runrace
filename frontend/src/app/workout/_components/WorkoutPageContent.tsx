"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Modal } from "@/app/_components/ui/Modal";
import { WorkoutCelebration } from "@/app/workout/_components/WorkoutCelebration";
import { WorkoutStatsGrid } from "@/app/workout/_components/WorkoutStatsGrid";
import { Alert } from "@/app/_components/ui/Alert";
import { useConfirm } from "@/app/_components/ConfirmProvider";
import { recordWorkoutStart } from "@/lib/api";
import { NsmSessionGuide } from "@/app/workout/_components/NsmSessionGuide";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useLocale } from "@/lib/i18n";
import { runningText } from "@/lib/i18n/personalRunning";
import { firstWorkoutText } from "@/lib/i18n/firstWorkout";
import { usePersonalRunning } from "@/lib/api/personalRunning";
import { useUnit } from "@/lib/UnitContext";
import { useWorkoutSessionContext } from "@/lib/WorkoutSessionProvider";
import type { LiveRivalGapEntry } from "@/lib/useWorkoutSession";
import { WorkoutCountdown } from "@/app/workout/_components/WorkoutCountdown";
import { RunLockOverlay } from "@/app/workout/_components/RunLockOverlay";
import { GhostPicker } from "@/app/workout/_components/GhostPicker";
import { HealthConnectImportBanner } from "@/app/_components/healthConnect/HealthConnectImportBanner";
import { GhostGapBanner } from "@/app/workout/_components/GhostGapBanner";
import { RivalGapBanner } from "@/app/workout/_components/RivalGapBanner";
import { useWakeLock } from "@/lib/useWakeLock";
import { isIosWeb } from "@/lib/nativeNav";
import { formatMonthDayTime } from "@/lib/format";
import { formatDistance } from "@/lib/units";
import {
  clearPendingWorkoutSave,
  isPendingWorkoutStorageKey,
  loadPendingWorkoutSaves,
  type PendingWorkoutSave,
} from "@/lib/workoutPendingSave";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWorkoutSave, type CelebrationState } from "./useWorkoutSave";
import { useWorkoutGhostRace } from "./useWorkoutGhostRace";
import { useWorkoutNsmGuide } from "./useWorkoutNsmGuide";
import { NsmPlanLookupNotice } from "@/app/_components/NsmPlanLookupNotice";
import { useWorkoutStop } from "./useWorkoutStop";
import { recordFirstUse, useFirstUsePreference } from "@/lib/firstUsePreferences";
import type { FirstUseKind } from "@/lib/firstUseEvents";

const permissionEvents = { granted: "LOCATION_GRANTED", denied: "LOCATION_DENIED", unavailable: "LOCATION_UNAVAILABLE" } as const;
const signalEvents = { ready: "GPS_FIX_READY", timeout: "GPS_FIX_TIMEOUT", unavailable: "GPS_FIX_UNAVAILABLE" } as const;

/** 러닝 화면에 동시에 띄우는 라이벌 격차 배너 상한 — 지도가 배너로 덮이지 않게. */
const MAX_RIVAL_GAP_BANNERS = 3;

const WorkoutMap = dynamic(() => import("@/app/workout/_components/WorkoutMap"), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 flex items-center justify-center bg-zinc-100 text-sm text-zinc-500">
      Loading map...
    </div>
  ),
});

export default function WorkoutPageContent() {
  const { user, loading } = useRequireAuth("/workout");
  const { t, locale } = useLocale();
  const first = firstWorkoutText[locale];
  const { unit } = useUnit();
  const session = useWorkoutSessionContext();
  const [celebration, setCelebration] = useState<CelebrationState | null>(null);
  const [countdownOwnerUid, setCountdownOwnerUid] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingSaves, setPendingSaves] = useState<PendingWorkoutSave[]>([]);
  const [lockedWorkoutId, setLockedWorkoutId] = useState<string | null>(null);
  const [showIosNotice, setShowIosNotice] = useState(false);
  const currentUserUidRef = useRef(user?.uid ?? null);
  currentUserUidRef.current = user?.uid ?? null;
  const ownerUid = user?.uid;
  const counting = ownerUid != null && countdownOwnerUid === ownerUid;

  const active = session.status !== "idle";
  const firstUse = useFirstUsePreference();
  const latestObservation = useRef<{ owner: string | null; permission?: FirstUseKind; signal?: FirstUseKind }>({ owner: null });
  const zeroRetryOwner = useRef<string | null>(null);
  const { permissionObserved, geoSignal } = session;
  useEffect(() => {
    const uid = ownerUid ?? null;
    if (latestObservation.current.owner !== uid) latestObservation.current = { owner: uid };
    if (!firstUse.allowed || active || !uid) return;
    const permission = permissionObserved ? permissionEvents[permissionObserved] : undefined;
    const signal = geoSignal ? signalEvents[geoSignal] : undefined;
    if (permission && permission !== latestObservation.current.permission && recordFirstUse(permission)) {
      latestObservation.current.permission = permission;
    }
    if (signal && permissionObserved !== "denied" && signal !== latestObservation.current.signal && recordFirstUse(signal)) {
      latestObservation.current.signal = signal;
    }
  }, [firstUse.allowed, active, geoSignal, ownerUid, permissionObserved]);
  const locked = session.clientWorkoutId != null && session.clientWorkoutId === lockedWorkoutId;

  /**
   * 라이벌 격차 배너 — 라이벌 1명당 한 줄만 남긴다.
   *
   * 서버는 (레이스 × 라이벌)마다 격차를 주는데, 격차는 레이스별 누적 거리를 포함하므로 같은
   * 사람이 레이스마다 다른 값으로 나온다. 그대로 렌더하면 "○○보다 8.5km 앞" 바로 밑에
   * "○○보다 7.5km 뒤"가 붙어 서로 모순돼 보이고(배너에 레이스 이름도 없다), 부호가 엇갈리면
   * 진동도 두 번 울린다.
   *
   * 어느 레이스를 남길지는 challengeId로 고정한다. "가장 접전인 레이스"로 고르면 핑마다
   * 선택이 바뀔 수 있는데, 배너 key가 userId라 재마운트되지 않아 추월 감지가 이전 레이스의
   * 부호와 비교된다 — 실제로는 순위가 그대로인데 "추월했다" 문구와 진동이 발동한다.
   */
  const liveRivalGaps = session.liveRivalGaps;
  const visibleRivalGaps = useMemo(() => {
    const perRival = new Map<string, LiveRivalGapEntry>();
    for (const gap of liveRivalGaps) {
      const prev = perRival.get(gap.userId);
      if (!prev || gap.challengeId < prev.challengeId) perRival.set(gap.userId, gap);
    }
    return [...perRival.values()]
      .sort((a, b) => a.challengeId - b.challengeId || a.userId.localeCompare(b.userId))
      .slice(0, MAX_RIVAL_GAP_BANNERS);
  }, [liveRivalGaps]);

  const { data: personalRunning, error: personalRunningError } =
    usePersonalRunning(!active && !celebration ? user ?? null : null, "WORKOUT");
  const suggestedGhost = personalRunningError ? null : personalRunning?.ghostId;
  const ghostRace = useWorkoutGhostRace(user ?? null, unit, session, suggestedGhost);
  const { ghost, elapsedMs: myElapsedMs, finished: ghostFinished, gapM: ghostGapM } = ghostRace;
  const { trainingPlan, isNsmDay, planStatus, retryPlan } = useWorkoutNsmGuide(user ?? null, session);

  // 러닝 중 화면이 꺼지지 않게 유지(포그라운드 GPS 유지). 미지원 브라우저는 무시.
  useWakeLock(session.status === "running");

  // iOS 웹/PWA는 백그라운드 GPS 한계가 있어 1회 안내.
  useEffect(() => {
    if (isIosWeb() && !localStorage.getItem("ios_run_notice_seen")) {
      setShowIosNotice(true);
    }
  }, []);

  const dismissIosNotice = useCallback(() => {
    localStorage.setItem("ios_run_notice_seen", "1");
    setShowIosNotice(false);
  }, []);

  const refreshPendingSaves = useCallback((uid: string) => {
    if (currentUserUidRef.current === uid) setPendingSaves(loadPendingWorkoutSaves(uid));
  }, []);

  useEffect(() => {
    setSaveError(null);
    setPendingSaves(ownerUid ? loadPendingWorkoutSaves(ownerUid) : []);
    if (!ownerUid) return;
    function refreshFromOtherTab(event: StorageEvent) {
      if (ownerUid && isPendingWorkoutStorageKey(event.key, ownerUid)) refreshPendingSaves(ownerUid);
    }
    window.addEventListener("storage", refreshFromOtherTab);
    return () => window.removeEventListener("storage", refreshFromOtherTab);
  }, [ownerUid, refreshPendingSaves]);

  // 서버가 끝내 받지 않는 기록(검증 실패 등)이 목록에 영구히 남지 않게, 확인을 거쳐 지울 수 있게 한다.
  const confirmDiscard = useConfirm();
  const discardPendingSave = useCallback(async (pending: PendingWorkoutSave) => {
    const confirmed = await confirmDiscard({
      title: t.workout_pending_discard_title,
      message: pending.savedWorkout ? t.workout_pending_discard_nsm_message : t.workout_pending_discard_message,
      confirmLabel: t.delete,
      cancelLabel: t.cancel,
      destructive: true,
    });
    if (!confirmed || currentUserUidRef.current !== pending.ownerUid) return;
    clearPendingWorkoutSave(pending.ownerUid, pending.snapshot.clientWorkoutId);
    setSaveError(null);
    refreshPendingSaves(pending.ownerUid);
  }, [confirmDiscard, refreshPendingSaves, t]);

  const saveSnapshot = useWorkoutSave({
    user, t, unit, currentUserUidRef, setSaveError, setSaving,
    onPendingChange: refreshPendingSaves, setCelebration,
  });
  const stop = useWorkoutStop({
    user: user ?? null,
    session,
    t,
    ghost,
    clearGhost: ghostRace.clear,
    trainingPlan,
    saveSnapshot,
    currentUserUidRef,
    setSaveError,
  });

  if (loading || !user) {
    return <div className="flex flex-1 items-center justify-center text-sm text-zinc-600">{t.loading}</div>;
  }

  const workoutId = session.clientWorkoutId;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const settings = /Android/i.test(ua) ? first.android
    : isIosWeb() || /iPhone|iPad|iPod/i.test(ua) ? first.ios : first.desktop;
  const stopTitle = stop.decision?.canSave ? first.zeroTitle : t.workout_no_route;
  const visibleCelebration = celebration?.ownerUid === ownerUid ? celebration : null;
  const guide = session.nsmWorkout?.session && workoutId ? (
    <NsmSessionGuide
      workout={session.nsmWorkout}
      distanceM={session.distanceM}
      elapsedSec={session.elapsedSec}
      paceWindow={session.paceWindow}
      running={session.status === "running"}
      onRepAction={locked ? undefined : (action, rep) => session.controlNsmRep(user.uid, workoutId, action, rep)}
    />
  ) : null;

  return (
    <div inert={locked} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {locked && active ? (
        <RunLockOverlay
          elapsedLabel={session.elapsedLabel}
          distanceM={session.distanceM}
          paceLabel={session.paceLabel}
          onUnlock={() => setLockedWorkoutId(null)}
          guide={guide}
        />
      ) : null}

      {visibleCelebration ? (
        <WorkoutCelebration
          recordId={visibleCelebration.recordId}
          personalBest={visibleCelebration.personalBest}
          achievements={visibleCelebration.achievements}
          ghostResult={visibleCelebration.ghostResult}
          ghostLabel={visibleCelebration.ghostLabel}
          showNsmCta={visibleCelebration.showNsmCta}
          personalRunUser={visibleCelebration.personalRun || visibleCelebration.shortRun ? user : undefined}
          explorationUser={visibleCelebration.shortRun ? undefined : user}
          shortRun={visibleCelebration.shortRun}
          onTryAgain={() => {
            const zero = visibleCelebration.shortRun?.distanceM === 0;
            zeroRetryOwner.current = zero ? user.uid : null;
            recordFirstUse(zero ? "ZERO_RETRY_TAP" : "SHORT_RETRY_TAP");
            setCelebration(null);
            session.retryGps();
          }}
          earned={visibleCelebration.earned}
        />
      ) : null}

      {stop.decision ? (
        <Modal title={stopTitle} onDismiss={() => stop.resolveStop("keep")}>
          <div className="break-keep [overflow-wrap:anywhere] p-5">
            <h2 className="text-lg font-bold">{stopTitle}</h2>
            <p className="mt-2 text-sm text-muted">{stop.decision.canSave ? first.zeroMessage : first.noRoute}</p>
            <div className="mt-4 grid gap-2">
              <button type="button" autoFocus onClick={() => {
                if (Math.round(session.distanceM) === 0) recordFirstUse("ZERO_KEEP_TAP");
                stop.resolveStop("keep");
                session.resume(user.uid);
              }}
                className="min-h-11 rounded-xl bg-night px-3 py-2 text-sm font-bold text-white">{first.keep}</button>
              {stop.decision.canSave ? (
                <button type="button" onClick={() => { recordFirstUse("ZERO_SAVE_TAP"); stop.resolveStop("save"); }}
                  className="min-h-11 rounded-xl border border-line px-3 py-2 text-sm font-semibold">{first.saveZero}</button>
              ) : null}
              <button type="button" onClick={() => {
                if (Math.round(session.distanceM) === 0) recordFirstUse("ZERO_DISCARD_TAP");
                stop.resolveStop("discard");
              }}
                className="min-h-11 rounded-xl px-3 py-2 text-sm font-semibold text-red-700">{first.discard}</button>
            </div>
          </div>
        </Modal>
      ) : null}

      <GhostPicker
        open={ghostRace.pickerOpen}
        onClose={ghostRace.closePicker}
        onSelect={ghostRace.select}
        user={user}
      />

      <div className="shrink-0 break-keep [overflow-wrap:anywhere] border-b border-zinc-200 bg-white px-4 py-2.5 sm:px-6 sm:py-3">
        <h1 className="text-lg font-semibold sm:text-xl">{t.workout_title}</h1>
        {!active && !visibleCelebration?.shortRun ? (
          <>
            <p className="mt-0.5 text-xs text-zinc-600">{first.rule}</p>
            <div className="flex flex-wrap gap-x-4 text-sm font-semibold">
              <Link className="inline-flex min-h-11 items-center text-ink underline" href="/workout/indoor"
                onClick={() => { if (!session.position || session.geoError) recordFirstUse("INDOOR_FALLBACK_TAP"); }}>{first.indoor}</Link>
              {(!session.position || session.geoError) && (
                <button type="button" className="min-h-11 text-ink underline" onClick={() => {
                  recordFirstUse("LOCATION_RETRY_TAP");
                  session.retryGps();
                }}>{first.retryLocation}</button>
              )}
            </div>
            {session.geoError && (
              <>
                <p role="status" className="text-xs text-red-800">{session.geoError}</p>
                <details>
                  <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold"
                    onClick={(event) => { if (!event.currentTarget.closest("details")?.open) recordFirstUse("LOCATION_SETTINGS_TAP"); }}>
                    {first.settings}
                  </summary>
                  <p className="pb-2 text-xs text-zinc-700">{settings}</p>
                </details>
              </>
            )}
            {!session.geoError && !session.position && <p className="text-xs text-zinc-600">{first.signal}</p>}
          </>
        ) : active ? <p className="mt-0.5 text-xs text-zinc-500">{t.workout_subtitle}</p> : null}
      </div>

      <div className="relative min-h-0 flex-1">
        <WorkoutMap
          path={session.path}
          position={session.position}
          follow={session.status === "running"}
          ghostPath={ghost?.path}
          ghostElapsedMs={myElapsedMs}
        />
        {counting ? (
          <WorkoutCountdown
            onGo={() => {
              // 실제로 시작된 경우에만 기록한다 — GPS 차단·인증 미확정으로 start가 조기
              // 반환해도 이력만 남으면 운영 화면의 "운동 시작" 건수가 실제와 어긋난다.
              if (session.start(user.uid, trainingPlan)) {
                void recordWorkoutStart(user).catch(() => undefined);
                if (zeroRetryOwner.current === user.uid) recordFirstUse("ZERO_RETRY_STARTED");
                zeroRetryOwner.current = null;
              }
            }}
            onComplete={() => setCountdownOwnerUid(null)}
          />
        ) : null}
        <div className="absolute left-3 right-3 top-3 z-10 flex flex-col gap-2">
          {(() => {
            const base = "rounded-xl px-3 py-2 text-sm shadow-sm";
            const tier = session.vehicleTier;
            const cls: Record<string, string> = {
              weak_gps: "bg-violet-50 text-violet-900",
              confirmed: "bg-red-50 text-red-800",
              suspect: "bg-amber-50 text-amber-800",
              recovering: "bg-blue-50 text-blue-800",
            };
            const msg: Record<string, string> = {
              weak_gps: t.workout_weak_gps,
              confirmed: t.workout_vehicle_confirmed,
              suspect: t.workout_vehicle_suspect,
              recovering: t.workout_vehicle_recovering,
            };
            // GPS 오류가 최우선 — 콜백이 끊긴 상태에선 나머지 배너가 전부 낡은 정보다.
            if (active && session.geoError) {
              return <div className={`${base} bg-red-50 text-red-700`}>{session.geoError}</div>;
            }
            // 방치 자동 일시정지가 tier보다 우선 — 이미 일시정지된 상태라 GPS 감시도
            // 꺼져 있고, tier 배너는 멈추기 직전의 낡은 판정이다.
            if (session.autoPaused) {
              return (
                <div className={`${base} bg-emerald-50 text-emerald-800`}>
                  {t.workout_auto_paused}
                </div>
              );
            }
            if (tier && cls[tier]) {
              return <div className={`${base} ${cls[tier]}`}>{msg[tier]}</div>;
            }
            return null;
          })()}
          {ghost && active && ghostGapM != null ? (
            <GhostGapBanner gapM={ghostGapM} ghostFinished={ghostFinished} unit={unit} />
          ) : null}
          {active
            ? visibleRivalGaps.map((g) => (
                <RivalGapBanner
                  key={`${g.challengeId}-${g.userId}`}
                  nickname={g.nickname ?? t.no_name}
                  gapM={g.gapM}
                  unit={unit}
                />
              ))
            : null}
        </div>
        {!session.position && !session.geoError ? (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-zinc-100/80 text-sm text-zinc-600">
            {t.workout_locating}
          </div>
        ) : null}
      </div>

      <div className="shrink-0 border-t border-zinc-200 bg-zinc-50 px-3 py-3 sm:px-4 sm:py-4">
        <div className="mx-auto max-w-2xl">
          {showIosNotice ? (
            <div className="mb-3 flex items-start justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <span>{t.ios_run_notice}</span>
              <button
                type="button"
                onClick={dismissIosNotice}
                className="shrink-0 font-medium text-amber-700 underline"
              >
                {t.confirm}
              </button>
            </div>
          ) : null}
          {active && workoutId ? (
            <button
              type="button"
              onClick={() => setLockedWorkoutId(workoutId)}
              className="mb-3 h-11 w-full rounded-xl border border-zinc-300 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-50"
            >
              🔒 {t.run_lock_button}
            </button>
          ) : null}
          {!locked ? guide : null}
          {!locked && (!active || session.nsmWorkout?.session === undefined) ? (
            <NsmPlanLookupNotice status={planStatus} retry={retryPlan} workout />
          ) : null}
          {isNsmDay && !active ? (
            <div className="mb-3 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-700">
              {t.nsm_workout_banner}
            </div>
          ) : null}
          {/* Health Connect 가져오기 배너 — 연결한 Android 앱 사용자에게, 가져올 기록이 있을 때만. */}
          {!active ? <HealthConnectImportBanner user={user} /> : null}
          {!active && !ghost && suggestedGhost != null ? (
            <button type="button" onClick={() => void ghostRace.selectSuggested(suggestedGhost)}
              disabled={ghostRace.loadingSuggestion}
              className="mb-2 min-h-11 w-full rounded-xl bg-violet-50 px-3 py-2 text-left text-sm font-semibold text-violet-800">
              {runningText[locale].ghost}
            </button>
          ) : null}
          {!active ? (
            ghost ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 text-sm">
                <span className="font-medium text-violet-800">
                  👻 {t.ghost_chip_selected(ghost.label)}
                </span>
                <div className="flex shrink-0 gap-3">
                  <button
                    type="button"
                    onClick={ghostRace.openPicker}
                    className="text-xs font-medium text-violet-700 underline"
                  >
                    {t.ghost_change}
                  </button>
                  <button
                    type="button"
                    onClick={ghostRace.clear}
                    className="text-xs font-medium text-violet-700 underline"
                  >
                    {t.ghost_clear}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={ghostRace.openPicker}
                className="mb-3 flex w-full items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <span className="min-w-0 flex-1 text-left">👻 {t.ghost_chip_label}</span>
                <span className="text-lg leading-none text-zinc-300" aria-hidden="true">›</span>
              </button>
            )
          ) : null}
          {saveError ? <Alert className="mb-3">{saveError}</Alert> : null}
          {!active ? (
            <div className="max-h-32 space-y-2 overflow-y-auto">
              {pendingSaves.filter((pending) => pending.ownerUid === user.uid).map((pending) => {
                const label = `${formatMonthDayTime(pending.snapshot.endedAt, locale)} · ${formatDistance(pending.snapshot.distanceM, unit)}`;
                return (
                  <div key={pending.snapshot.clientWorkoutId} className="mb-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => void saveSnapshot(pending)}
                      disabled={saving || counting}
                      className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-left text-sm font-medium text-white disabled:opacity-50"
                    >
                      <span className="truncate">{label}</span>
                      <span className="shrink-0">{saving ? t.saving : t.retry}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void discardPendingSave(pending)}
                      disabled={saving || counting}
                      aria-label={`${label} ${t.delete}`}
                      className="min-h-11 shrink-0 rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-600 hover:bg-zinc-50 disabled:opacity-50"
                    >
                      {t.delete}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
          <WorkoutStatsGrid
            status={session.status}
            elapsedLabel={session.elapsedLabel}
            distanceM={session.distanceM}
            paceLabel={session.paceLabel}
            onStart={() => {
              recordFirstUse("GPS_START_TAP");
              setSaveError(null);
              setCountdownOwnerUid(user.uid);
            }}
            onPause={() => session.pause(user.uid)}
            onResume={() => session.resume(user.uid)}
            onStop={() => {
              const rounded = Math.round(session.distanceM);
              if (rounded > 0 && rounded < 300 && session.path.length) recordFirstUse("SHORT_SAVE_TAP");
              stop.requestStop();
            }}
            startDisabled={saving || counting || session.geoStartBlocked}
            stopDisabled={saving}
          />
        </div>
      </div>
    </div>
  );
}
