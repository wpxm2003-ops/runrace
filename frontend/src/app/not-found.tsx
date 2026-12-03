"use client";

import Link from "next/link";
import { PageLayout } from "@/app/_components/PageLayout";
import { useLocale } from "@/lib/i18n";

/**
 * 없는 주소의 안내 화면. 정적 export가 이 화면을 out/404.html로 굽고, nginx가 매칭되지 않는
 * 경로에 404 상태와 함께 돌려준다(예전엔 모든 경로가 홈 HTML 200 — soft-404였다).
 * Next가 noindex 메타를 자동으로 붙인다.
 */
export default function NotFound() {
  const { t } = useLocale();

  return (
    <PageLayout title={t.not_found_title}>
      <p className="text-sm leading-relaxed text-muted">{t.not_found_desc}</p>
      <Link
        href="/"
        className="mt-5 inline-flex min-h-10 items-center justify-center rounded-control bg-brand px-4 text-xs font-bold text-night hover:bg-brand-hover active:bg-brand-pressed"
      >
        {t.not_found_home}
      </Link>
    </PageLayout>
  );
}
