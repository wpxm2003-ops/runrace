"use client";

import { PageLayout } from "@/app/_components/PageLayout";
import { Card } from "@/app/_components/ui/Card";
import { ShareButton } from "@/app/_components/ShareButton";
import {
  GuideBullets,
  GuideCard,
  GuideCtaCard,
  GuideRelatedLink,
  GuideSectionCard,
} from "@/app/guides/_components/GuideArticleParts";
import { shareGuide } from "@/lib/appUrl";
import { useLocale } from "@/lib/i18n";
import { formatPaceSec } from "@/lib/nsm";
import { PACE_CHART, formatRaceTime, subTKindSummaries, subTPaces } from "@/lib/nsmGuides/paces";
import { THRESHOLD_PACE } from "@/lib/nsmGuides/thresholdPace";
import { seoHref } from "@/lib/seo";
import { useSeoHref } from "@/lib/useSeoHref";

// 표의 숫자는 NSM 코치와 같은 함수로 계산한다 — 언어와 상관없어 모듈에서 한 번만 만든다.
const KINDS = subTKindSummaries();
const CHART = PACE_CHART.map((group) => ({
  ...group,
  rows: group.timesSec.map((timeSec) => ({ timeSec, ...subTPaces(group.distanceM, timeSec) })),
}));

export default function ThresholdPaceArticle() {
  const { t, locale } = useLocale();
  const href = useSeoHref();
  const copy = THRESHOLD_PACE[locale];
  const { offsets, table } = copy;

  const onShare = () => shareGuide(seoHref("/guides/threshold-pace", locale), t.guide_threshold_title);

  return (
    <PageLayout title={t.guide_threshold_title} actions={<ShareButton onShare={onShare} />}>
      <Card>
        <p className="text-sm leading-relaxed text-zinc-700">{copy.intro}</p>
      </Card>

      <GuideSectionCard section={copy.method} />

      <GuideCard heading={offsets.heading}>
        <p className="mt-2 text-sm leading-relaxed text-zinc-700">{offsets.lead}</p>
        <GuideBullets
          items={KINDS.map(({ minutes, offsetSec, restMinSec, restMaxSec }) => {
            const rest = offsets.rest(restMinSec, restMaxSec);
            return offsetSec === 0 ? offsets.atThreshold(minutes, rest) : offsets.slower(minutes, offsetSec, rest);
          })}
        />
      </GuideCard>

      <GuideCard heading={table.heading}>
        <p className="mt-2 text-sm leading-relaxed text-zinc-700">{table.lead}</p>
        {CHART.map((group) => (
          <div key={group.key} className="mt-4 overflow-x-auto">
            <table className="w-full text-right text-sm tabular-nums">
              <caption className="pb-1 text-left text-sm font-semibold text-ink">
                {table.caption(table.distance[group.key])}
              </caption>
              <thead className="text-xs text-zinc-500">
                <tr className="border-b border-zinc-100">
                  <th scope="col" className="py-2 pr-2 text-left font-medium">{table.record}</th>
                  <th scope="col" className="px-2 py-2 font-medium">{table.threshold}</th>
                  {KINDS.map((k) => (
                    <th key={k.minutes} scope="col" className="py-2 pl-2 font-medium">{table.rep(k.minutes)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {group.rows.map((row) => (
                  <tr key={row.timeSec}>
                    <th scope="row" className="py-1.5 pr-2 text-left font-medium text-zinc-700">
                      {formatRaceTime(row.timeSec)}
                    </th>
                    <td className="px-2 py-1.5 font-semibold text-ink">{formatPaceSec(row.threshold)}</td>
                    {[row.short, row.medium, row.long].map((s) => (
                      <td key={s.kind} className="py-1.5 pl-2 text-zinc-700">
                        {formatPaceSec(s.targetPaceSec ?? row.threshold)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </GuideCard>

      <GuideSectionCard section={copy.tips} />

      <GuideCtaCard cta={copy.cta} href={href("/training")} />
      <GuideRelatedLink href={href("/guides/norwegian-method")} label={copy.related} />
    </PageLayout>
  );
}
