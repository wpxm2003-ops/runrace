"use client";

import { useEffect, useState } from "react";
import { fetchNsmReportShare } from "@/lib/api";
import type { NsmSharedReport } from "@/lib/api/types";
import { useLocale } from "@/lib/i18n";
import { parseNsmReportShareToken } from "@/lib/nsmReportRoute";
import ShareSummary from "../ShareSummary";

export default function NsmSharedReportPage() {
  const { t } = useLocale();
  const [report, setReport] = useState<NsmSharedReport | null>();

  useEffect(() => {
    let request = 0;
    function clear() {
      request++;
      setReport(undefined);
    }
    async function load() {
      clear();
      if (document.visibilityState === "hidden") return;
      const current = request;
      const token = parseNsmReportShareToken(window.location.hash);
      try {
        const summary = token ? await fetchNsmReportShare(token) : null;
        if (request === current) setReport(summary);
      } catch {
        if (request === current) setReport(null);
      }
    }
    void load();
    document.addEventListener("visibilitychange", load);
    window.addEventListener("hashchange", load);
    window.addEventListener("pageshow", load);
    window.addEventListener("pagehide", clear);
    return () => {
      request++;
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("hashchange", load);
      window.removeEventListener("pageshow", load);
      window.removeEventListener("pagehide", clear);
    };
  }, []);

  return (
    <article className="mx-auto w-full max-w-sm space-y-4 px-4 py-6">
      <h1 className="text-lg font-bold">{t.nsm_share_summary}</h1>
      {report ? <ShareSummary report={report} /> : report === null
        ? <p role="status">{t.nsm_block_not_found}</p>
        : <div role="status" aria-label={t.nsm_report_title} className="h-8 w-8 animate-spin rounded-full border-2 border-brand border-t-transparent" />}
    </article>
  );
}
