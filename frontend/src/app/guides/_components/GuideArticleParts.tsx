import Link from "next/link";
import type { ReactNode } from "react";
import { Card } from "@/app/_components/ui/Card";
import type { GuideCta, GuideSection } from "@/lib/nsmGuides/types";

/** NSM 가이드 글 공용 조각 — 소제목은 h2(페이지 제목 h1 아래), 문단·목록은 정적 HTML에 그대로 남는다. */

export function GuideCard({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <Card className="mt-4">
      <h2 className="text-base font-semibold text-ink">{heading}</h2>
      {children}
    </Card>
  );
}

export function GuideSectionCard({ section }: { section: GuideSection }) {
  return (
    <GuideCard heading={section.heading}>
      {section.paragraphs?.map((p) => (
        <p key={p} className="mt-2 text-sm leading-relaxed text-zinc-700">{p}</p>
      ))}
      {section.bullets ? <GuideBullets items={section.bullets} /> : null}
    </GuideCard>
  );
}

export function GuideBullets({ items }: { items: string[] }) {
  return (
    <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-zinc-700">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/** 글 끝의 NSM 코치 바로가기. */
export function GuideCtaCard({ cta, href }: { cta: GuideCta; href: string }) {
  return (
    <Card className="mt-6 border-brand/30 bg-brand-soft">
      <h2 className="text-base font-semibold text-ink">{cta.title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-zinc-700">{cta.body}</p>
      <Link
        href={href}
        className="mt-4 inline-flex min-h-11 items-center justify-center rounded-control bg-brand px-5 text-sm font-semibold text-night hover:bg-brand-hover active:bg-brand-pressed"
      >
        {cta.label}
      </Link>
    </Card>
  );
}

export function GuideRelatedLink({ href, label }: { href: string; label: string }) {
  return (
    <div className="mt-4 text-center">
      <Link href={href} className="text-sm text-zinc-500 underline hover:text-zinc-700">
        {label}
      </Link>
    </div>
  );
}
