"use client";

import { PageLayout } from "@/app/_components/PageLayout";
import { Card } from "@/app/_components/ui/Card";
import { ShareButton } from "@/app/_components/ShareButton";
import {
  GuideCard,
  GuideCtaCard,
  GuideRelatedLink,
  GuideSectionCard,
} from "@/app/guides/_components/GuideArticleParts";
import { shareGuide } from "@/lib/appUrl";
import { weekdayLabels } from "@/lib/format";
import { useLocale } from "@/lib/i18n";
import { formatPaceSec, thresholdFromRace, weeklyPlan } from "@/lib/nsm";
import { NORWEGIAN_METHOD } from "@/lib/nsmGuides/norwegianMethod";
import { EXAMPLE_BAND, EXAMPLE_RACE, EXAMPLE_SUBT_DAYS, formatRaceTime } from "@/lib/nsmGuides/paces";
import { seoHref } from "@/lib/seo";
import { useSeoHref } from "@/lib/useSeoHref";

// 예시 숫자는 NSM 코치와 같은 함수로 계산한다 — 언어와 상관없어 모듈에서 한 번만 만든다.
const EXAMPLE_THRESHOLD = thresholdFromRace(EXAMPLE_RACE.distanceM, EXAMPLE_RACE.timeSec);
const EXAMPLE_WEEK = weeklyPlan(EXAMPLE_THRESHOLD, EXAMPLE_SUBT_DAYS, EXAMPLE_BAND);

export default function NorwegianMethodArticle() {
  const { t, locale } = useLocale();
  const href = useSeoHref();
  const copy = NORWEGIAN_METHOD[locale];
  const { example } = copy;
  const days = weekdayLabels(locale, true);

  const onShare = () => shareGuide(seoHref("/guides/norwegian-method", locale), t.guide_nsm_title);

  return (
    <PageLayout title={t.guide_nsm_title} actions={<ShareButton onShare={onShare} />}>
      <Card>
        <p className="text-sm leading-relaxed text-zinc-700">{copy.intro}</p>
      </Card>

      {copy.sections.map((s) => (
        <GuideSectionCard key={s.heading} section={s} />
      ))}

      <GuideCard heading={example.heading}>
        <p className="mt-2 text-sm leading-relaxed text-zinc-700">
          {example.lead(formatRaceTime(EXAMPLE_RACE.timeSec), formatPaceSec(EXAMPLE_THRESHOLD))}
        </p>
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-xs font-medium text-zinc-500">
            <tr className="border-b border-zinc-100">
              <th scope="col" className="w-14 py-2 pr-3 font-medium">{example.dayColumn}</th>
              <th scope="col" className="py-2 font-medium">{example.sessionColumn}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {EXAMPLE_WEEK.map((s) => (
              <tr key={s.day}>
                <th scope="row" className="py-2 pr-3 align-top font-medium text-zinc-500">{days[s.day]}</th>
                <td className={`py-2 ${s.isSubT ? "font-semibold text-ink" : "text-zinc-700"}`}>
                  {s.isSubT
                    ? example.subT(s.repAmount ?? 0, s.reps ?? 0, s.restSec ?? 0, formatPaceSec(s.targetPaceSec ?? EXAMPLE_THRESHOLD))
                    : s.kind === "LONGRUN"
                      ? `${t.nsm_longrun_title} · ${t.nsm_longrun_sub}`
                      : `${t.nsm_easy_title} · ${t.nsm_easy_sub}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs leading-relaxed text-zinc-500">{example.note}</p>
      </GuideCard>

      {copy.more.map((s) => (
        <GuideSectionCard key={s.heading} section={s} />
      ))}

      <GuideCtaCard cta={copy.cta} href={href("/training")} />
      <GuideRelatedLink href={href("/guides/threshold-pace")} label={copy.related} />
    </PageLayout>
  );
}
