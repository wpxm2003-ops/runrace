"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useLocale } from "@/lib/i18n";
import { nsmReportHref, parseNsmBlockId } from "@/lib/nsmReportRoute";
import { useRequireAuth } from "@/lib/useRequireAuth";
import NsmBlockReportContent from "./NsmBlockReportContent";

function PrivatePreview() {
  const id = parseNsmBlockId(useSearchParams().get("id"));
  const { user, loading } = useRequireAuth(id == null ? "/training/report" : nsmReportHref(id));
  const { t } = useLocale();
  if (loading || !user) return null;
  if (id == null) return <Link href="/training/report">{t.nsm_block_not_found}</Link>;
  return <NsmBlockReportContent key={`${user.uid}:${id}`} id={id} user={user} />;
}

export default function NsmBlockPreviewPage() {
  return <Suspense><PrivatePreview /></Suspense>;
}
