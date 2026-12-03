import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import TreadmillPaceContent from "../_components/TreadmillPaceContent";
import { koOnlyPageMetadata } from "@/lib/seo";
import { KO_CRUMBS } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = koOnlyPageMetadata("treadmillPace");

export default function TreadmillPacePage() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", KO_CRUMBS.treadmillPace)} />
      <TreadmillPaceContent />
    </>
  );
}
