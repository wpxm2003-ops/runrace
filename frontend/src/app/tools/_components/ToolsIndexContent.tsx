"use client";

import Link from "next/link";
import { PageLayout } from "@/app/_components/PageLayout";
import { useLocale } from "@/lib/i18n";
import { useSeoHref } from "@/lib/useSeoHref";

export default function ToolsIndexContent() {
  const { t } = useLocale();
  const href = useSeoHref();

  return (
    <PageLayout title={t.tools_title}>
      <div className="grid gap-3">
        <Link href={href("/tools/pace-calculator")} className="rounded-2xl bg-white p-5 shadow-sm hover:bg-zinc-50">
          <div className="text-base font-semibold">{t.tools_pace_card_title}</div>
          <div className="mt-1 text-sm text-zinc-600">{t.tools_pace_card_desc}</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-500">{t.tools_pace_card_long}</p>
        </Link>
        <Link href={href("/tools/treadmill-pace")} className="rounded-2xl bg-white p-5 shadow-sm hover:bg-zinc-50">
          <div className="text-base font-semibold">{t.tools_tm_card_title}</div>
          <div className="mt-1 text-sm text-zinc-600">{t.tools_tm_card_desc}</div>
          <p className="mt-2 text-sm leading-relaxed text-zinc-500">{t.tools_tm_card_long}</p>
        </Link>
      </div>
    </PageLayout>
  );
}
