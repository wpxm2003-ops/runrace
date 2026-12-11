"use client";

import { ChallengeListItem } from "@/app/_components/ChallengeListItem";
import { SkeletonLines } from "@/app/_components/ui/Skeleton";
import type { ChallengeListItem as ChallengeListItemType } from "@/lib/api/types";
import { useLocale } from "@/lib/i18n";
import { useInfiniteScroll } from "@/lib/useInfiniteScroll";

type ChallengePage = { items: ChallengeListItemType[]; hasNext: boolean };

/** useSWRInfinite 결과에서 목록 렌더링에 필요한 부분만 받는다(공개·내 레이스 공통). */
type InfiniteResult = {
  data?: ChallengePage[];
  size: number;
  setSize: (size: number | ((s: number) => number)) => Promise<unknown> | unknown;
  isLoading: boolean;
  isValidating: boolean;
};

/**
 * 레이스 목록 무한스크롤 — 초기 스켈레톤 / 빈 상태 / 아이템 + 센티넬을 한 곳에서 처리한다.
 * 공개 레이스 목록과 내 레이스 목록이 공통으로 사용한다.
 */
export function ChallengeInfiniteList({
  result,
  emptyLabel,
  skeletonCount = 3,
  showJoinedBadge = false,
  showCrewBadge = true,
  forceLoading = false,
}: {
  result: InfiniteResult;
  emptyLabel: string;
  skeletonCount?: number;
  showJoinedBadge?: boolean;
  /** 크루 레이스 전용 화면에선 끈다 — 전 행이 크루 레이스라 라벨이 정보가 아니다. */
  showCrewBadge?: boolean;
  /** 인증 복원 대기 등으로 아직 fetch를 시작하지 않은 동안 빈 상태 대신 스켈레톤을 보여준다. */
  forceLoading?: boolean;
}) {
  const { t } = useLocale();
  const { data: pages, size, setSize, isLoading, isValidating } = result;

  const items = pages ? pages.flatMap((p) => p.items) : [];
  const hasNext = pages ? (pages[pages.length - 1]?.hasNext ?? false) : false;
  const initialLoading = (isLoading || forceLoading) && !pages;

  const sentinelRef = useInfiniteScroll({ hasNext, isValidating, setSize, size });

  // grid-cols-1(=minmax(0,1fr))이 없으면 암묵 열이 auto라 카드의 최소 내용폭(줄바꿈 안 되는 제목+배지)만큼
  // 열이 넓어져 바깥 박스를 뚫는다 — 배지 글자가 긴 영어에서 드러났다.
  return (
    <div className="mt-3 grid grid-cols-1 gap-2">
      {initialLoading ? (
        <SkeletonLines count={skeletonCount} />
      ) : items.length === 0 ? (
        <div className="text-sm text-zinc-600">{emptyLabel}</div>
      ) : (
        <>
          {items.map((c) => (
            <ChallengeListItem
              key={c.id}
              challenge={c}
              showJoinedBadge={showJoinedBadge}
              showCrewBadge={showCrewBadge}
            />
          ))}
          {hasNext ? (
            <div ref={sentinelRef} className="py-3 text-center text-sm text-zinc-400">
              {t.loading}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
