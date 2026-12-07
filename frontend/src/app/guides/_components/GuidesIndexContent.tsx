"use client";

import { PageLayout } from "@/app/_components/PageLayout";
import { NavRowButton } from "@/app/_components/NavRowButton";
import { useLocale } from "@/lib/i18n";
import { GUIDES } from "@/lib/guides";
import { nativeNavigate } from "@/lib/nativeNav";
import { useSeoHref } from "@/lib/useSeoHref";

export default function GuidesIndexContent() {
  const { t } = useLocale();
  const href = useSeoHref();

  return (
    <PageLayout title={t.guide_list_title}>
      <div className="flex flex-col gap-3">
        {GUIDES.map((g) => (
          <section key={g.slug}>
            <NavRowButton
              title={g.title(t)}
              subtitle={g.desc(t)}
              onClick={() => nativeNavigate(href(g.href))}
            />
            {/* 정적 HTML에 남는 소개 문단 — JS를 실행하지 않는 크롤러도 각 가이드가 무엇인지 읽는다. */}
            <p className="mt-2 px-1 text-sm leading-relaxed text-muted">{g.summary(t)}</p>
          </section>
        ))}
      </div>
    </PageLayout>
  );
}
