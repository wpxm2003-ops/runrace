import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import AppGuideContent from "@/app/guides/_components/AppGuideContent";
import { pageMetadata } from "@/lib/seo";
import { guideAppCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guideApp", "es");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("es", guideAppCrumbs("es"))} />
      <AppGuideContent />
    </>
  );
}
