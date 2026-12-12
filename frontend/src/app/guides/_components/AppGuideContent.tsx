"use client";

import { renderBold } from "@/lib/renderBold";
import { PageLayout } from "@/app/_components/PageLayout";
import { Card } from "@/app/_components/ui/Card";
import { ShareButton } from "@/app/_components/ShareButton";
import { EnableNotificationsButton } from "@/app/guides/_components/EnableNotificationsButton";
import { shareGuide } from "@/lib/appUrl";
import { useLocale } from "@/lib/i18n";
import { isCrewAvailable } from "@/lib/crewAccess";
import { seoHref } from "@/lib/seo";

export default function AppGuideContent() {
  const { t, locale } = useLocale();

  const sections = [
    { h: t.guide_app_s1_h, b: t.guide_app_s1_b },
    { h: t.guide_app_s5_h, b: t.guide_app_s5_b },
    { h: t.guide_app_s2_h, b: t.guide_app_s2_b, note: t.detail_gps_scoring },
    // 크루는 한국어 사용자에게만 열려 있다(crewAccess) — 다른 언어 가이드에서는 소개하지 않는다.
    ...(isCrewAvailable(locale) ? [{ h: t.guide_app_s6_h, b: t.guide_app_s6_b }] : []),
    { h: t.guide_app_s3_h, b: t.guide_app_s3_b },
    { h: t.guide_app_s7_h, b: t.guide_app_s7_b },
    { h: t.guide_app_s8_h, b: t.guide_app_s8_b },
  ];

  const onShare = () => shareGuide(seoHref("/guides/app", locale), t.guide_app_title);

  return (
    <PageLayout title={t.guide_app_title} actions={<ShareButton onShare={onShare} />}>
      <Card>
        <p className="text-sm leading-relaxed text-zinc-700">{t.guide_app_intro}</p>
      </Card>

      {sections.map((s, i) => (
        <Card key={i} className="mt-4">
          <div className="text-base font-semibold">{s.h}</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-700">{s.b}</p>
          {s.note ? <p className="mt-2 text-sm leading-relaxed text-zinc-700">{s.note}</p> : null}
        </Card>
      ))}

      <Card className="mt-4">
        <div className="text-base font-semibold">{t.guide_app_s4_h}</div>
        <p className="mt-2 text-sm leading-relaxed text-zinc-700">{renderBold(t.guide_app_s4_b)}</p>
        <p className="mt-3 text-base font-semibold text-zinc-900">{t.guide_app_s4_emphasis}</p>
        <div className="mt-4">
          <EnableNotificationsButton />
        </div>
      </Card>
    </PageLayout>
  );
}
