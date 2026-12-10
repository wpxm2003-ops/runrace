"use client";

import Link from "next/link";
import { useLocale } from "@/lib/i18n";
import { nsmFaq } from "@/lib/nsmGuides/faq";
import { useSeoHref } from "@/lib/useSeoHref";

/**
 * NSM 코치 아래 자주 묻는 질문(정적 콘텐츠) — 페이지 JSON-LD의 FAQPage와 같은 문답이다.
 * 로그인 확인 중에도 렌더해 프리렌더 HTML에 남긴다.
 */
export function NsmFaqSection() {
  const { t, locale } = useLocale();
  const href = useSeoHref();
  const faq = nsmFaq(locale);

  return (
    <>
      <section className="mt-8">
        <h2 className="text-base font-semibold text-ink">{faq.title}</h2>
        <div className="mt-2 space-y-4">
          {faq.items.map(({ q, a }) => (
            <div key={q}>
              <h3 className="text-sm font-semibold text-zinc-800">{q}</h3>
              <p className="mt-1 text-sm leading-relaxed text-zinc-600">{a}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-6">
        <h2 className="text-base font-semibold text-ink">{faq.moreTitle}</h2>
        <ul className="mt-2 space-y-1.5 text-sm">
          <li>
            <Link href={href("/guides/norwegian-method")} className="text-zinc-600 underline hover:text-zinc-800">
              {t.guide_nsm_title}
            </Link>
          </li>
          <li>
            <Link href={href("/guides/threshold-pace")} className="text-zinc-600 underline hover:text-zinc-800">
              {t.guide_threshold_title}
            </Link>
          </li>
        </ul>
      </section>
    </>
  );
}
