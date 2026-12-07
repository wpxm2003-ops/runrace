import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import AppGuideContent from "@/app/guides/_components/AppGuideContent";
import { pageMetadata } from "@/lib/seo";
import { guideAppCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guideApp", "ja");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ja", guideAppCrumbs("ja"))} />
      <AppGuideContent />
    </>
  );
}
