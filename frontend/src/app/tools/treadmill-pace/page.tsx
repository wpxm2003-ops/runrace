import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import TreadmillPaceContent from "@/app/tools/_components/TreadmillPaceContent";
import { pageMetadata } from "@/lib/seo";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("treadmillPace", "ko");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", crumbs("treadmillPace", "ko"))} />
      <TreadmillPaceContent />
    </>
  );
}
