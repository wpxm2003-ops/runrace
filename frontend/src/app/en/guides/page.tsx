import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import GuidesIndexContent from "@/app/guides/_components/GuidesIndexContent";
import { pageMetadata } from "@/lib/seo";
import { guidesCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guides", "en");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("en", guidesCrumbs("en"))} />
      <GuidesIndexContent />
    </>
  );
}
