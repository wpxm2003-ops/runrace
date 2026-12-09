import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import IosGuideContent from "@/app/guides/_components/IosGuideContent";
import { pageMetadata } from "@/lib/seo";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, iosInstallHowToJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guideIos", "ja");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ja", crumbs("guideIos", "ja"))} />
      <JsonLd data={iosInstallHowToJsonLd("ja")} />
      <IosGuideContent />
    </>
  );
}
