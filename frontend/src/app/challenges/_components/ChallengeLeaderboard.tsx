"use client";

import { memo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/app/_components/ui/Badge";
import { Card } from "@/app/_components/ui/Card";
import { ShowMoreToggle } from "@/app/_components/ui/ShowMoreToggle";
import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import { formatDistanceAmount } from "@/lib/units";
import { formatHms } from "@/lib/paceMath";
import { formatDateTimeMinute } from "@/lib/format";
import { useCollapsibleList } from "@/lib/useCollapsibleList";
import type { ChallengeMember, PacerInfo } from "@/lib/api/types";
import {
  boardEntries,
  formatPacerKm,
  formatPacerPace,
  formatPacerProgressKm,
  PACER_DAILY_RUN_SEC,
  pacerDailyKm,
  pacerOutcome,
  visibleBoardEntries,
} from "@/lib/pacer";

/** userId → 현재 사용자 기준 누적 전적. */
export type HeadToHeadMap = Map<string, { wins: number; losses: number }>;

const MEDALS = ["🥇", "🥈", "🥉"] as const;

/** 접힌 상태에서 보여줄 상위 순위 수 — 참여 인원이 최대 50명까지 늘 수 있어 나머지는 펼치기로 본다. */
const COLLAPSED_RANKS = 5;

/** 순위 배지: 1~3위는 메달, 그 외(또는 메달 비표시)는 숫자 원형. */
const RankBadge = memo(function RankBadge({
  rank,
  medal,
}: {
  rank: number;
  medal: boolean;
}) {
  if (medal && rank <= 3) {
    return (
      <span className="shrink-0 text-lg leading-none" aria-hidden>
        {MEDALS[rank - 1]}
      </span>
    );
  }
  return (
    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-500">
      {rank}
    </span>
  );
});

type MemberRowProps = {
  member: ChallengeMember;
  rank: number;
  isMe: boolean;
  showMedal: boolean;
  showRank: boolean;
  goalKm: number;
  /** 지정 시(종료된 레이스의 라이벌 행) 나와의 누적 전적을 표시한다. */
  record?: { wins: number; losses: number };
  /** 지정 시 다른 참가자 행에 콕 찌르기 버튼을 표시한다(진행 중·참여자일 때만 부모가 전달). */
  onNudge?: (targetUserId: string, variant: number) => void;
  nudging?: boolean;
  nudged?: boolean;
};

/**
 * 리더보드 한 줄. memo로 감싸 부모(상세 페이지)의 메뉴 토글·투표 등
 * 무관한 상태 변경 시 재렌더되지 않도록 격리한다.
 * 강조 색: 내 행=초록, 라이벌 행=주황(라벨로 이유 안내).
 */
const MemberRow = memo(function MemberRow({
  member: m,
  rank,
  isMe,
  showMedal,
  showRank,
  goalKm,
  record,
  onNudge,
  nudging,
  nudged,
}: MemberRowProps) {
  const { unit } = useUnit();
  const [pickerOpen, setPickerOpen] = useState(false);
  const pct = Math.min(100, Math.max(0, Number(m.progressPercent) || 0));
  const pctLabel = Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
  const isRival = m.isRival && !isMe;
  const { t, locale } = useLocale();

  const rowAccent = isMe
    ? "border border-emerald-200 bg-emerald-50"
    : isRival
      ? "border border-amber-200 bg-amber-50"
      : "";
  const nameColor = isMe
    ? "font-semibold text-emerald-900"
    : isRival
      ? "font-semibold text-amber-900"
      : "text-zinc-900";

  return (
    <div className={`rounded-xl p-3 ${rowAccent}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          {showRank ? <RankBadge rank={rank} medal={showMedal} /> : null}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className={`truncate text-sm font-medium ${nameColor}`}>
                {m.nickname ?? t.no_name}
              </span>
              {isMe ? (
                <Badge tone="emerald">{t.me_label}</Badge>
              ) : isRival ? (
                <Badge tone="amber">{t.rival_label}</Badge>
              ) : null}
            </div>
            {m.liveActive ? (
              <div
                className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-emerald-600"
                role="status"
              >
                <span aria-hidden>🏃</span>
                <span>{t.live_runner_badge}</span>
              </div>
            ) : null}
            {m.finished ? (
              <div className="mt-0.5 text-[11px] font-medium text-emerald-600">
                {t.detail_finished_badge}
                {m.finishedAt ? ` · ${formatDateTimeMinute(m.finishedAt, locale)}` : ""}
              </div>
            ) : null}
            {record ? (
              <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                {record.wins === 0 && record.losses === 0
                  ? t.head_to_head_first
                  : t.head_to_head_record(record.wins, record.losses)}
              </div>
            ) : null}
            {onNudge && !isMe && !m.finished ? (
              pickerOpen ? (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {t.nudge_presets.map((label, i) => (
                    <button
                      key={i}
                      type="button"
                      disabled={nudging}
                      onClick={() => {
                        setPickerOpen(false);
                        onNudge(m.userId, i);
                      }}
                      className="rounded-md border border-zinc-200 px-1.5 py-0.5 text-[10px] text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={nudging}
                  onClick={() => {
                    if (nudged) { toast.error(t.nudge_already_sent); return; }
                    setPickerOpen(true);
                  }}
                  className="mt-1 rounded-md border border-zinc-200 px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-50 disabled:opacity-50"
                >
                  👊 {t.nudge_btn}
                </button>
              )
            ) : null}
          </div>
        </div>
        <div className="shrink-0 text-right tabular-nums">
          <div className={`text-sm font-semibold ${isMe ? "text-emerald-700" : "text-zinc-900"}`}>
            {pctLabel}%
          </div>
          <div className={`mt-0.5 text-[11px] ${isMe ? "text-emerald-700" : "text-zinc-500"}`}>
            {formatDistanceAmount(m.totalKm, unit)} / {formatDistanceAmount(goalKm, unit)} {unit}
          </div>
        </div>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-100">
        <div
          className={`h-full rounded-full transition-all ${isMe ? "bg-emerald-600" : "bg-ink"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
});

/**
 * 페이서 봇 한 줄 — 사람 행과 섞여 보이지 않게 순위 숫자 대신 🤖, "봇" 뱃지, 점선 테두리,
 * 회색 진행바로 구분한다. 콕 찌르기·전적·라이브 뱃지는 없다(봇은 사용자가 아니다).
 */
const PacerBoardRow = memo(function PacerBoardRow({
  pacer,
  goalKm,
  hasStarted,
  hasEnded,
}: {
  pacer: PacerInfo;
  goalKm: number;
  hasStarted: boolean;
  hasEnded: boolean;
}) {
  const { unit } = useUnit();
  const { t, locale } = useLocale();
  const pct = Math.min(100, Math.max(0, Number(pacer.progressPercent) || 0));
  const pctLabel = Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
  // 하루치 거리는 서버가 내려준 하루 달리는 시간 기준(없으면 30분).
  const daily = formatPacerKm(
    pacerDailyKm(pacer.paceSecPerKm, pacer.dailyRunMinutes ? pacer.dailyRunMinutes * 60 : PACER_DAILY_RUN_SEC),
    unit,
  );
  const progress = formatPacerProgressKm(pacer.totalKm, unit);
  const desc = !hasStarted
    ? t.pacer_row_desc_upcoming(daily)
    : hasEnded
    ? t.pacer_row_desc_final(progress, daily)
    : t.pacer_row_desc(progress, daily);

  return (
    <div
      className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-3"
      data-testid="pacer-row"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="shrink-0 text-lg leading-none" aria-hidden>
            🤖
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="min-w-0 break-words text-sm font-medium text-zinc-700">
                {t.pacer_name(formatPacerPace(pacer.paceSecPerKm, unit))}
              </span>
              <Badge tone="neutral">{t.pacer_bot_badge}</Badge>
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {desc}
            </div>
            {pacer.finished ? (
              <div className="mt-0.5 text-[11px] font-medium text-zinc-500">
                {t.detail_finished_badge}
                {pacer.finishedAt ? ` · ${formatDateTimeMinute(pacer.finishedAt, locale)}` : ""}
              </div>
            ) : null}
          </div>
        </div>
        <div className="shrink-0 text-right tabular-nums">
          <div className="text-sm font-semibold text-zinc-700">{pctLabel}%</div>
          <div className="mt-0.5 text-[11px] text-zinc-500">
            {formatDistanceAmount(pacer.totalKm, unit)} / {formatDistanceAmount(goalKm, unit)} {unit}
          </div>
        </div>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-200">
        <div
          className="h-full rounded-full bg-zinc-400 transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
});

/**
 * 끝난 레이스에서 나와 페이서 비교 한 줄. 졌을 때도 "…까지 N!"로 추격 프레이밍을 쓴다
 * (결과 화면에서 패배감을 주지 않는다 — ResultSummary와 같은 원칙).
 */
const PacerResult = memo(function PacerResult({
  me,
  pacer,
}: {
  me: ChallengeMember;
  pacer: PacerInfo;
}) {
  const { t } = useLocale();
  const { unit } = useUnit();
  const pace = formatPacerPace(pacer.paceSecPerKm, unit);
  const outcome = pacerOutcome(me, pacer);
  let text: string;
  if (outcome.result === "beat") {
    text = t.pacer_result_beat(pace);
  } else if (outcome.result === "tie") {
    text = t.pacer_result_tie(pace);
  } else {
    const gap = outcome.gapSec != null
      ? formatHms(outcome.gapSec)
      : `${formatDistanceAmount(outcome.gapKm ?? 0, unit)} ${unit}`;
    text = t.pacer_result_behind(pace, gap);
  }
  return (
    <div
      className="mb-4 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm font-medium text-zinc-800"
      role="status"
    >
      {text}
    </div>
  );
});

type ChallengeLeaderboardProps = {
  members: ChallengeMember[];
  goalKm: number;
  hasStarted: boolean;
  hasEnded: boolean;
  /** 내 행 강조용 — 내 백엔드 userId (me.id). */
  myUserId: string | null;
  /** 페이서 봇. 사람 목록 사이에 순위 밖 한 줄로 끼워 보여 준다. */
  pacer?: PacerInfo | null;
  /** 종료된 레이스 — userId별 나와의 누적 전적(라이벌 참여자만). 미전달 시 전적 미표시. */
  headToHead?: HeadToHeadMap;
  /** 지정 시 다른 참가자에게 콕 찌르기 버튼 노출(진행 중·참여자일 때만 전달). */
  onNudge?: (targetUserId: string, variant: number) => void;
  nudgingId?: string | null;
  nudgedIds?: Set<string>;
};

/**
 * 종료된 레이스의 "승부욕 자극" 한 줄 — 내 최종 순위 + 바로 위 상대를 추격하는 프레이밍.
 * 패배("졌어요") 대신 "…까지 N초!"로 표현해 다시 뛰고 싶게 만든다.
 */
const ResultSummary = memo(function ResultSummary({
  members,
  myUserId,
  unit,
}: {
  members: ChallengeMember[];
  myUserId: string;
  unit: ReturnType<typeof useUnit>["unit"];
}) {
  const { t } = useLocale();
  // 사람이 나 혼자면(페이서 레이스) 1위가 곧 우승이 아니다 — 서버 resolveWinner도 1인이면 승자 없음.
  if (members.length <= 1) return null;
  const idx = members.findIndex((m) => m.userId === myUserId);
  if (idx < 0) return null;
  const me = members[idx];
  const rank = me.finalRank ?? idx + 1;
  const anyProgress = members.some((m) => Number(m.totalKm) > 0);

  let text: string;
  if (!anyProgress) {
    text = t.result_draw;
  } else if (rank === 1) {
    text = t.result_winner();
  } else {
    const above = members[idx - 1];
    if (!above) return null;
    const aboveName = above.nickname ?? t.no_name;
    let gap: string;
    if (me.finishedAt && above.finishedAt) {
      const sec = Math.abs(
        Math.round(
          (new Date(me.finishedAt).getTime() - new Date(above.finishedAt).getTime()) / 1000,
        ),
      );
      // 격차는 시계가 아니라 기록 값 — WorkoutComparisonCard의 시간 델타와 같은 표기(무패딩)를 쓴다.
      gap = formatHms(sec);
    } else {
      const diffKm = Math.max(0, Number(above.totalKm) - Number(me.totalKm));
      gap = `${formatDistanceAmount(diffKm, unit)} ${unit}`;
    }
    text = t.result_chase(aboveName, gap);
  }

  return (
    <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900">
      {text}
    </div>
  );
});

export const ChallengeLeaderboard = memo(function ChallengeLeaderboard({
  members,
  goalKm,
  hasStarted,
  hasEnded,
  myUserId,
  pacer,
  headToHead,
  onNudge,
  nudgingId,
  nudgedIds,
}: ChallengeLeaderboardProps) {
  const { t } = useLocale();
  const { unit } = useUnit();
  // 서버가 순위 순으로 내려주므로 앞에서 자르면 곧 상위 순위다.
  const { visible: visibleMembers, hiddenCount, expanded, toggle } =
    useCollapsibleList(members, COLLAPSED_RANKS);
  // 페이서는 사람 순번을 밀어내지 않는다(봇은 순위 밖) — 접힘 개수도 사람 기준이다.
  const entries = visibleBoardEntries(
    boardEntries(members, pacer, hasStarted),
    visibleMembers.length,
  );
  const me = myUserId ? members.find((m) => m.userId === myUserId) : undefined;
  const heading = !hasStarted
    ? t.detail_progress_scheduled
    : hasEnded
    ? t.detail_progress_ended
    : t.detail_progress;

  return (
    <Card className="mt-6">
      <div className="text-base font-semibold">{heading}</div>
      <div className="mt-4">
        {/* 혼자 달린 페이서 레이스의 승부는 PacerResult 한 줄이 말한다. */}
        {hasEnded && myUserId ? (
          <ResultSummary members={members} myUserId={myUserId} unit={unit} />
        ) : null}
        {hasEnded && me && pacer ? <PacerResult me={me} pacer={pacer} /> : null}
        <div className="flex flex-col gap-3">
          {entries.map((entry) => {
            if (entry.kind === "pacer") {
              return (
                <PacerBoardRow
                  key="pacer"
                  pacer={entry.pacer}
                  goalKm={goalKm}
                  hasStarted={hasStarted}
                  hasEnded={hasEnded}
                />
              );
            }
            const m = entry.member;
            const idx = entry.index;
            const hasProgress = Number(m.totalKm) > 0;
            return (
            <MemberRow
              key={m.userId}
              member={m}
              rank={m.finalRank ?? idx + 1}
              isMe={myUserId != null && m.userId === myUserId}
              showRank={hasStarted && (!hasEnded || hasProgress)}
              showMedal={hasEnded && hasProgress}
              goalKm={goalKm}
              record={m.isRival ? headToHead?.get(m.userId) : undefined}
              onNudge={onNudge}
              nudging={nudgingId === m.userId}
              nudged={nudgedIds?.has(m.userId)}
            />
            );
          })}
        </div>
        {hiddenCount > 0 ? (
          <ShowMoreToggle
            open={expanded}
            onToggle={toggle}
            moreLabel={t.list_show_more_people(hiddenCount)}
            lessLabel={t.list_show_less}
          />
        ) : null}
      </div>
    </Card>
  );
});
