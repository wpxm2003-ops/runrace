"use client";

import type { WeeklyGoalStatus } from "@/lib/api/types";
import { runningText } from "@/lib/i18n/personalRunning";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import {
  formatWeeklyGoalProgress,
  formatWeeklyGoalRemaining,
  weeklyGoalProgress,
} from "@/lib/weeklyGoal";

function StreakChip({ days, label }: { days: number; label: string }) {
  if (days <= 0) return null; // 끊긴 연속(0일)은 보여주지 않는다 — 패배감 프레이밍 방지
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-pill bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand">
      <span aria-hidden="true">🔥</span>
      {label}
    </span>
  );
}

/**
 * 홈 주간 영역의 개인 목표. 진행 상황과 연속 기록을 보여 주고 설정·수정 시트를 연다.
 */
export function WeeklyGoalCard({
  status,
  loading,
  onOpen,
}: {
  status: WeeklyGoalStatus | undefined;
  loading: boolean;
  onOpen: () => void;
}) {
  const { t, locale } = useLocale();
  const s = runningText[locale];
  const { unit } = useUnit();

  if (!status) {
    return loading ? (
      <div className="my-2 h-10 animate-pulse rounded-control bg-zinc-50" aria-label={t.loading} />
    ) : null; // 조회 실패 시 홈의 나머지를 가리지 않도록 카드만 숨긴다
  }

  const state = weeklyGoalProgress(status);
  const handleTap = () => {
    void track("weekly_goal_card_tap", { state: state.kind });
    onOpen();
  };

  if (state.kind === "none") {
    return (
      <button
        type="button"
        onClick={handleTap}
        data-testid="weekly-goal-card"
        data-state="none"
        className="flex min-h-11 w-full items-center gap-2 rounded-control px-1 py-2.5 text-left hover:bg-zinc-50"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink">{t.weekly_goal_set_title}</span>
          <span className="mt-0.5 block text-xs leading-snug text-muted">
            {s.goalBasis}
          </span>
          {state.streakDays > 0 ? (
            <span className="mt-1.5 block">
              <StreakChip days={state.streakDays} label={t.weekly_goal_streak(state.streakDays)} />
            </span>
          ) : null}
        </span>
        <span className="max-w-[40%] rounded-control border border-line px-2 py-1 text-center text-xs font-semibold text-ink">
          {t.weekly_goal_set_cta}
        </span>
      </button>
    );
  }

  const achieved = state.kind === "achieved";
  const progress = formatWeeklyGoalProgress(state.goal, state.current, unit, t);
  return (
    <button
      type="button"
      onClick={handleTap}
      aria-label={`${t.weekly_goal_edit_label}: ${progress.current} / ${progress.target}`}
      data-testid="weekly-goal-card"
      data-state={state.kind}
      className="block min-h-11 w-full rounded-control px-1 py-2.5 text-left hover:bg-zinc-50"
    >
      <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className={`text-sm font-semibold ${achieved ? "text-emerald-800" : "text-ink"}`}>
          {achieved ? t.weekly_goal_achieved_label : t.weekly_goal_label}
        </span>
        <StreakChip days={state.streakDays} label={t.weekly_goal_streak(state.streakDays)} />
      </span>
      <span className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-sm font-bold tabular-nums text-ink">
          {progress.current}
          <span className="ml-1 text-sm font-bold tracking-normal text-muted">/ {progress.target}</span>
        </span>
        <span className="min-w-0 text-xs text-muted">
          {achieved
            ? t.weekly_goal_achieved_desc
            : t.weekly_goal_remaining(formatWeeklyGoalRemaining(state.goal.type, state.remaining, unit, t))}
        </span>
      </span>
      {/* 버튼 안이라 ui/ProgressBar(div) 대신 같은 모양의 span으로 그린다(버튼 내용은 phrasing content). */}
      <span
        role="progressbar"
        aria-label={t.weekly_goal_progress_label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(state.percent)}
        className="mt-1 block h-1 w-full overflow-hidden rounded-pill bg-zinc-100"
      >
        <span
          className={`block h-full rounded-pill transition-[width] duration-500 ${achieved ? "bg-emerald-500" : "bg-zinc-500"}`}
          style={{ width: `${state.percent}%` }}
        />
      </span>
      <span className="mt-1 block text-xs text-muted">{s.goalBasis}</span>
      {status.currentGoalWeeks != null && status.bestGoalWeeks != null && status.bestGoalWeeks > 0 ? (
        <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
          <span>{s.weeklyCurrent} · {status.currentGoalWeeks} {s.weekUnit}</span>
          <span>{s.weeklyBest} · {status.bestGoalWeeks} {s.weekUnit}</span>
        </span>
      ) : null}
    </button>
  );
}
