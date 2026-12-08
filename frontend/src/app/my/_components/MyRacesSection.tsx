"use client";

import type { User } from "firebase/auth";
import { Alert } from "@/app/_components/ui/Alert";
import { SectionHeader } from "@/app/_components/ui/SectionHeader";
import { ChallengeInfiniteList } from "@/app/_components/ChallengeInfiniteList";
import {
  RacePhaseFilter,
  type RacePhaseFilterValue,
} from "@/app/_components/RacePhaseFilter";
import { useMyChallengeListInfinite, toDisplayError } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { useRacePhaseListRestore, useRestoredRacePhase } from "@/app/_components/useRacePhaseList";

const STORE_KEY = "page:my";

/** 내가 참여한 레이스 — 예정·진행중 / 종료 2탭 + 무한스크롤. */
export function MyRacesSection({ user }: { user: User }) {
  const { t } = useLocale();

  // ── 탭·페이지수·스크롤 복원(이전 방문 값) ──────────────────────────
  const [phase, setPhase] = useRestoredRacePhase(STORE_KEY);
  const result = useMyChallengeListInfinite(user, phase);
  const { error } = result;
  const handlePhaseChange = useRacePhaseListRestore(STORE_KEY, phase, setPhase, result);

  const labels: Record<RacePhaseFilterValue, string> = {
    active: t.races_filter_active,
    ended: t.races_filter_ended,
  };

  return (
    <section className="mt-9">
      <SectionHeader title={t.my_races_heading} />
      <div className="mt-3">
        <RacePhaseFilter
          value={phase}
          onChange={handlePhaseChange}
          labels={labels}
          ariaLabel={t.races_filter_label}
        />
      </div>
      {error ? <Alert className="mt-3">{toDisplayError(error)}</Alert> : null}
      <ChallengeInfiniteList
        result={result}
        emptyLabel={t.my_races_empty}
        skeletonCount={2}
        showJoinedBadge
      />
    </section>
  );
}
