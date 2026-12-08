"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { toast } from "sonner";
import type { PrizeResult, PrizeRow } from "@/lib/api/types";
import { usePrizes, invalidatePrizes } from "@/lib/api/hooks";
import { isStaleAuthError } from "@/lib/api/apiError";
import { fetchMyPrizeResult, fetchPrizeImageObjectUrl } from "@/lib/api/prizes";
import { handleAuthFailure } from "@/lib/auth";
import { useLocale } from "@/lib/i18n";
import { ImageLightbox } from "@/app/_components/ImageLightbox";

export function ChallengePrizes({
  challengeId,
  user,
  hasEnded,
  myRank,
}: {
  challengeId: number;
  user: User | null;
  hasEnded: boolean;
  myRank: number | null;
}) {
  const { t } = useLocale();
  const { data: prizes } = usePrizes(challengeId, user);
  const [open, setOpen] = useState(false);
  // 비공개 경품 이미지는 연 계정의 uid와 함께 들고, 지금 사용자와 같을 때만 보여 준다.
  const [viewer, setViewer] = useState<{ url: string; uid: string } | null>(null);
  const [loadingRank, setLoadingRank] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<PrizeResult | null>(null);
  const currentUid = user?.uid ?? null;
  // 이미지 요청이 끝난 시점의 사용자와 비교하려고 렌더마다 최신 uid를 둔다.
  const currentUidRef = useRef(currentUid);
  currentUidRef.current = currentUid;
  const viewerUrl = viewer && viewer.uid === currentUid ? viewer.url : null;

  useEffect(() => {
    if (!viewer) return;
    return () => URL.revokeObjectURL(viewer.url);
  }, [viewer]);

  // 다른 탭에서 계정이 바뀌거나 로그아웃해도 이 컴포넌트가 남으면 이전 계정 이미지가 보인다 —
  // 상태를 비워 위 effect 정리에서 revoke한다(표시는 viewerUrl이 이미 막는다).
  useEffect(() => {
    if (viewer && viewer.uid !== currentUid) setViewer(null);
  }, [viewer, currentUid]);

  if (!prizes || prizes.length === 0) return null;
  const awardType = prizes[0].awardType;

  async function openPrizeImage(rank: number) {
    if (!user) return;
    setLoadingRank(rank);
    try {
      const url = await fetchPrizeImageObjectUrl(challengeId, rank, user);
      // 기다리는 사이 계정이 바뀌었거나 로그아웃했으면 이전 계정의 이미지를 띄우지 않고 버린다.
      if (currentUidRef.current !== user.uid) {
        URL.revokeObjectURL(url);
        return;
      }
      setViewer({ url, uid: user.uid });
      void invalidatePrizes(challengeId);
    } catch (error) {
      // 로그아웃으로 멈춘 오래된 요청은 오류로 알리지 않는다.
      if (isStaleAuthError(error)) return;
      if (handleAuthFailure(error)) return;
      toast.error(t.prize_load_error);
    } finally {
      setLoadingRank(null);
    }
  }

  async function checkRandomResult() {
    if (!user) {
      toast.info(t.prize_login_required);
      return;
    }
    setChecking(true);
    try {
      const next = await fetchMyPrizeResult(challengeId, user);
      setResult(next);
      if (next.status === "BEFORE_END") toast.info(t.prize_random_before_end);
      if (next.status === "NOT_ELIGIBLE") toast.info(t.prize_random_not_eligible);
      if (next.status === "NOT_WINNER") toast.info(t.prize_random_not_winner);
      if (next.status === "WINNER") toast.success(t.prize_random_winner(next.prizeName ?? ""));
    } catch (error) {
      if (handleAuthFailure(error)) return;
      toast.error(t.prize_result_error);
    } finally {
      setChecking(false);
    }
  }

  function onRankPrizeClick(prize: PrizeRow) {
    if (!prize.hasImage) return;
    if (hasEnded && myRank === prize.rank) {
      void openPrizeImage(prize.rank);
    } else if (!hasEnded) {
      toast.info(t.prize_locked_before_end);
    } else {
      toast.info(t.prize_locked_not_winner(prize.rank));
    }
  }

  const wonPrize =
    result?.status === "WINNER"
      ? prizes.find((prize) => prize.rank === result.prizeRank) ?? null
      : null;

  return (
    <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between font-medium"
      >
        <span>{t.prize_view_toggle(prizes.length)}</span>
        <span className="text-amber-700">{open ? "▲" : "▼"}</span>
      </button>

      {open && awardType === "RANDOM_FINISHER" ? (
        <div className="mt-3">
          <p className="text-xs leading-relaxed text-amber-800">{t.prize_random_public_hint}</p>
          <button
            type="button"
            disabled={checking}
            onClick={() => void checkRandomResult()}
            className="mt-3 w-full rounded-control bg-brand px-3 py-2 text-sm font-bold text-night hover:bg-brand-hover disabled:opacity-50"
          >
            {checking ? t.prize_checking : t.prize_check_result}
          </button>
          {wonPrize ? (
            <div className="mt-3 flex items-center gap-2 rounded-lg bg-white px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-semibold">{wonPrize.name}</span>
              {wonPrize.hasImage ? (
                <button
                  type="button"
                  disabled={loadingRank === wonPrize.rank}
                  onClick={() => void openPrizeImage(wonPrize.rank)}
                  className="shrink-0 rounded-control bg-brand px-2.5 py-1 text-xs font-bold text-night hover:bg-brand-hover disabled:opacity-50"
                >
                  {loadingRank === wonPrize.rank ? t.prize_opening : t.prize_view_image}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {open && awardType === "RANK" ? (
        <ul className="mt-2 space-y-1.5">
          {prizes.map((prize) => {
            const canView = hasEnded && myRank === prize.rank;
            return (
              <li key={prize.rank} className="flex items-center gap-2">
                <span className="font-semibold">{t.prize_rank_label(prize.rank)}</span>
                <span className="min-w-0 flex-1 truncate">{prize.name}</span>
                {prize.hasImage ? (
                  <button
                    type="button"
                    disabled={loadingRank === prize.rank}
                    onClick={() => onRankPrizeClick(prize)}
                    className={
                      canView
                        ? "shrink-0 rounded-control bg-brand px-2.5 py-1 text-xs font-bold text-night hover:bg-brand-hover disabled:opacity-50"
                        : "shrink-0 rounded-lg border border-amber-300 px-2.5 py-1 text-xs text-amber-700"
                    }
                  >
                    {canView
                      ? loadingRank === prize.rank
                        ? t.prize_opening
                        : prize.viewed
                          ? t.prize_view_again
                          : t.prize_view_image
                      : t.prize_locked_label}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {viewerUrl ? (
        <ImageLightbox
          imageUrls={[viewerUrl]}
          alt={t.prize_viewer_alt}
          onClose={() => setViewer(null)}
          zIndexClass="z-[120]"
        />
      ) : null}
    </div>
  );
}
