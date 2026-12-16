"use client";

import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import { formatDistance, formatPaceSecPerUnit } from "@/lib/units";
import { useEffect, useMemo, useRef, useState } from "react";
import { nativeNavigate } from "@/lib/nativeNav";
import { markNsmCtaShown } from "@/lib/nsmCta";
import { track } from "@/lib/analytics";
import type { Achievement, PersonalBest } from "@/lib/api/types";
import { achievementViews, type AchievementTone } from "@/lib/achievements";
import { celebrationTone } from "@/lib/celebration";
import type { GhostRaceResult } from "@/lib/ghostRace";
import type { User } from "firebase/auth";
import type { RunBadge } from "@/lib/api/personalRunning";
import { PersonalRunCard } from "@/app/_components/PersonalRunCard";
import { runningText } from "@/lib/i18n/personalRunning";
import { explorationCopy } from "@/lib/i18n/explorationCopy";
import { streetDistance } from "@/lib/explorationStreets";
import { useWorkoutExploration } from "@/lib/useWorkoutExploration";
import { firstWorkoutText } from "@/lib/i18n/firstWorkout";
import { formatClock } from "@/lib/workoutDisplay";
import { Modal } from "@/app/_components/ui/Modal";
import { recordFirstUse } from "@/lib/firstUsePreferences";

const CONFETTI_COLORS = ["#f59e0b", "#ef4444", "#3b82f6", "#10b981", "#8b5cf6", "#ec4899"] as const;
const AUTO_NAVIGATE_SEC = 15;

/**
 * 저장 직후 축하/결과 모달. 기록 요약(시간·거리·페이스)은 싣지 않는다 — 확인 버튼이나
 * 자동 이동으로 곧장 가는 상세 화면이 같은 값을 더 자세히 보여주므로 중복이었다.
 *
 * <p>호출부는 이 모달을 <b>보여줄 카드가 있을 때만</b> 렌더해야 한다({@link celebrationTone}).
 * 카드가 없으면 모달 대신 상세로 바로 이동시키는 것이 호출부 책임이다.
 */
type WorkoutCelebrationProps = {
  recordId: number;
  personalBest?: PersonalBest | null;
  /** 서버가 판정한 오늘의 성과(최대 3개). <b>내세울 게 없으면 빈 배열이 온다.</b> */
  achievements?: Achievement[];
  ghostResult?: GhostRaceResult | null;
  ghostLabel?: string | null;
  /** 고스트 패배 시 NSM 훈련 제안 — 게이트(접전·연패·7일 캡·플랜 없음)는 호출부에서 통과된 값. */
  showNsmCta?: boolean;
  personalRunUser?: User | null;
  explorationUser?: User | null;
  earned?: RunBadge[];
  shortRun?: { distanceM: number; durationSec: number };
  onTryAgain?: () => void;
};

function pbDaysLabel(days: number, t: ReturnType<typeof useLocale>["t"]): string {
  if (days < 1) return "";
  if (days < 30) return t.pb_days_since(Math.round(days));
  if (days < 365) return t.pb_months_since(Math.round(days / 30));
  return t.pb_years_since(Math.round(days / 365));
}

export function WorkoutCelebration({
  recordId,
  personalBest = null,
  achievements = [],
  ghostResult = null,
  ghostLabel = null,
  showNsmCta = false,
  personalRunUser,
  explorationUser,
  earned,
  shortRun,
  onTryAgain,
}: WorkoutCelebrationProps) {
  const { t, locale } = useLocale();
  const s = runningText[locale];
  const first = firstWorkoutText[locale];
  const { unit } = useUnit();
  const [remaining, setRemaining] = useState(AUTO_NAVIGATE_SEC);
  const navigatedRef = useRef(false);

  const views = achievementViews(achievements, t, unit);
  // 고스트 패배·무승부는 결과와 훈련 제안만 담백하게 — confetti·🎉는 축하할 일에만.
  const { celebratory } = celebrationTone({
    achievementCount: views.length,
    personalBest,
    ghostResult,
    ghostLabel,
  });

  const message = useMemo(() => {
    const msgs = t.celebration_messages;
    // Math.random은 이 컴포넌트에서 서버가 아닌 클라이언트에서만 실행됨(mount 시 1회)
    return msgs[Math.floor(Math.random() * msgs.length)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goRecords = (explore = false) => {
    if (navigatedRef.current) return;
    navigatedRef.current = true;
    nativeNavigate(`/workouts/${recordId}${explore ? "?exploration=1" : ""}`);
  };

  const goTraining = () => {
    if (navigatedRef.current) return;
    navigatedRef.current = true;
    void track("nsm_cta_click");
    nativeNavigate("/training");
  };

  // 실제로 화면에 뜬 순간에만 7일 캡을 소비한다(저장 실패로 모달이 안 뜨면 캡 유지).
  // 카드 렌더 조건과 같은 truthy 판정을 써야 한다 — 어긋나면 화면에 없는 CTA가
  // 7일 캡(markNsmCtaShown)과 노출 지표를 먹는다.
  const nsmCtaVisible = showNsmCta && ghostResult != null && !!ghostLabel;
  useEffect(() => {
    if (!nsmCtaVisible) return;
    markNsmCtaShown();
    void track("nsm_cta_shown");
  }, [nsmCtaVisible]);

  useEffect(() => {
    if (personalRunUser || shortRun) return;
    setRemaining(AUTO_NAVIGATE_SEC);
    navigatedRef.current = false;
    const interval = window.setInterval(() => {
      setRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          goRecords();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
    // 마운트 1회만 — goRecords는 navigatedRef로 중복 이동을 막는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personalRunUser, shortRun]);

  const particles = useMemo(
    () =>
      Array.from({ length: 48 }, (_, i) => ({
        id: i,
        left: `${(i * 17) % 100}%`,
        delay: `${(i % 8) * 0.08}s`,
        duration: `${1.8 + (i % 5) * 0.25}s`,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        rotate: `${(i * 47) % 360}deg`,
      })),
    [],
  );

  const title = shortRun ? first.shortSaved(shortRun.distanceM)
    : celebratory || !ghostLabel ? t.celebration_title : t.ghost_result_title(ghostLabel);

  return (
    <Modal title={title} onDismiss={() => goRecords()}>
      {celebratory && !shortRun ? (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {particles.map((p) => (
            <span
              key={p.id}
              className="confetti-piece absolute top-0 block h-3 w-2 rounded-sm opacity-90"
              style={{ left: p.left, backgroundColor: p.color, animationDelay: p.delay, animationDuration: p.duration, transform: `rotate(${p.rotate})` }}
            />
          ))}
        </div>
      ) : null}

      <div
        className="relative z-10 break-keep [overflow-wrap:anywhere] p-4 text-center sm:p-6"
      >
        {shortRun && (
          <div className="mb-3 text-left">
            <h2 className="text-lg font-bold">{title}</h2>
            <p className="mt-1 text-sm tabular-nums text-ink">{formatClock(shortRun.durationSec)}</p>
            <p className="mt-2 text-sm text-muted">{first.rule}</p>
            <p className="mt-2 text-sm text-muted">{first.signal}</p>
            <div className="mt-3 grid gap-2">
              <button type="button" onClick={onTryAgain}
                className="min-h-11 rounded-xl bg-night px-3 py-2 text-sm font-bold text-white">{first.tryNow}</button>
              <button type="button" onClick={() => {
                if (navigatedRef.current) return;
                navigatedRef.current = true;
                recordFirstUse(shortRun.distanceM === 0 ? "ZERO_INDOOR_TAP" : "SHORT_INDOOR_TAP");
                nativeNavigate("/workout/indoor");
              }}
                className="min-h-11 rounded-xl border border-line px-3 py-2 text-sm font-semibold">{first.indoor}</button>
            </div>
          </div>
        )}
        {explorationUser && (
          <WorkoutDiscovery key={explorationUser.uid} user={explorationUser} recordId={recordId} onExplore={() => goRecords(true)} />
        )}
        {personalRunUser && (
          <div className="mb-3">
            {!shortRun && <h2 className="mb-2 text-lg font-bold text-ink">{s.saved}</h2>}
            <PersonalRunCard key={personalRunUser.uid} user={personalRunUser} completion earned={earned} showRule={!shortRun} />
          </div>
        )}
        {celebratory && !shortRun ? (
          <>
            <div className="text-4xl">🎉</div>
            <h2 className="mt-3 text-xl font-semibold text-zinc-900">{t.celebration_title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-600">{message}</p>
          </>
        ) : null}

        {personalBest && (() => {
          const distLabels: Record<string, string> = { "3k": t.pb_3k, "5k": t.pb_5k, "10k": t.pb_10k, half: t.pb_half, marathon: t.pb_marathon };
          const distLabel = distLabels[personalBest.distanceKey] ?? personalBest.distanceKey;
          const faster = personalBest.previousPaceSec - personalBest.newPaceSec;
          const daysLabel = pbDaysLabel(personalBest.daysSincePrevious, t);
          return (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left">
              <p className="text-sm font-semibold text-amber-800">
                🏅 {distLabel} {t.pb_new_record}
              </p>
              <div className="mt-1 flex items-center gap-2 text-sm">
                <span className="font-mono text-zinc-400 line-through">{formatPaceSecPerUnit(personalBest.previousPaceSec)}</span>
                <span className="text-zinc-400">→</span>
                <span className="font-mono font-semibold text-amber-700">{formatPaceSecPerUnit(personalBest.newPaceSec)}</span>
                <span className="text-xs text-amber-600">({t.pb_seconds_faster(faster)})</span>
              </div>
              {daysLabel ? (
                <p className="mt-0.5 text-xs text-amber-500">{daysLabel}</p>
              ) : null}
            </div>
          );
        })()}

        {(() => {
          if (views.length === 0) return null;
          const toneClass: Record<AchievementTone, string> = {
            gold: "border-amber-200 bg-amber-50 text-amber-800",
            crew: "border-sky-200 bg-sky-50 text-sky-800",
            plain: "border-zinc-200 bg-zinc-50 text-zinc-700",
          };
          return (
            <div className="mt-3">
              <div className="mb-1.5 text-left text-xs font-medium text-zinc-500">
                {t.ach_heading}
              </div>
              <div className="flex flex-col gap-1.5">
                {views.map((v, i) => (
                  <div
                    key={i}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left ${toneClass[v.tone]}`}
                  >
                    <span className="shrink-0 text-base">{v.icon}</span>
                    <span className="text-sm font-medium">{v.text}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {ghostResult && ghostLabel && (() => {
          const deltaSec = Math.round(Math.abs(ghostResult.deltaMs) / 1000);
          const faster = ghostResult.deltaMs < 0;
          const tied = deltaSec === 0;
          const overlapLabel = formatDistance(ghostResult.overlapDistanceM, unit);
          return (
            <div className="mt-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-left">
              <p className="text-sm font-semibold text-violet-800">👻 {t.ghost_result_title(ghostLabel)}</p>
              <p className="mt-1 text-sm font-semibold text-violet-700">
                {tied
                  ? t.ghost_result_tied
                  : faster
                    ? t.ghost_result_faster(deltaSec)
                    : t.ghost_result_slower(deltaSec)}
              </p>
              <p className="mt-0.5 text-xs text-violet-500">{t.ghost_result_overlap(overlapLabel)}</p>
              {nsmCtaVisible && !faster && !tied ? (
                <button
                  type="button"
                  onClick={goTraining}
                  className="mt-2 w-full rounded-control bg-brand py-2 text-xs font-bold text-night hover:bg-brand-hover"
                >
                  {t.ghost_nsm_cta(deltaSec)}
                </button>
              ) : null}
            </div>
          );
        })()}

        <button type="button" onClick={() => goRecords()}
          className="mt-5 h-12 w-full rounded-xl bg-zinc-900 text-sm font-medium text-white hover:bg-zinc-800">
          {shortRun ? first.details : personalRunUser ? s.skip : t.celebration_confirm}
        </button>
        {!personalRunUser && !shortRun ? <p className="mt-2 text-xs text-zinc-400">{t.celebration_auto(remaining)}</p> : null}
      </div>
    </Modal>
  );
}

function WorkoutDiscovery({ user, recordId, onExplore }: { user: User; recordId: number; onExplore: () => void }) {
  const { locale } = useLocale();
  const { unit } = useUnit();
  const copy = explorationCopy[locale];
  const { result } = useWorkoutExploration(user, true, recordId, true);
  const workout = result.status === "ready" ? result.data.workout : null;
  const routeStatus = result.status === "ready" ? result.data.routeStatus : null;
  return (
    <section className="mb-4 rounded-2xl border border-[#f5decc] bg-[#fff8f1] px-3.5 py-3 text-start" aria-label={copy.title}>
      <h2 className="text-sm font-extrabold text-[#212844]">{copy.title}</h2>
      {result.status === "loading" && <p className="mt-1 text-sm" role="status">{copy.loading}</p>}
      {result.status === "error" && <p className="mt-1 text-sm" role="status">{copy.error}</p>}
      {result.status === "ready" && !workout && (
        <p className="mt-1 text-sm" role="status">{routeStatus === "EXCLUDED" ? copy.excluded : copy.empty}</p>
      )}
      {workout && (
        <div className="mt-1" role="status">
          <p className="text-sm text-[#414961]">{workout.newMeters > 0 ? copy.fresh : copy.none}</p>
          <strong data-testid="completion-street-distance"
            className={`text-[26px] font-extrabold tracking-tight ${workout.newMeters > 0 ? "text-[#c6440a]" : "text-[#414e7d]"}`}>
            {streetDistance(workout.newMeters, unit, locale)}
          </strong>
          <p className="text-xs text-[#646b7e]">{copy.approximate}</p>
          {routeStatus === "PARTIAL" && <p className="mt-1 text-xs text-[#646b7e]">{copy.partial}</p>}
        </div>
      )}
      <button type="button" onClick={onExplore}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-[#414e7d] underline underline-offset-4">
        {copy.open}
      </button>
    </section>
  );
}
