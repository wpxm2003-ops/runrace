import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import IosGuideContent from "@/app/guides/_components/IosGuideContent";
import { pageMetadata } from "@/lib/seo";
import { guideIosCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, iosInstallHowToJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guideIos", "es");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("es", guideIosCrumbs("es"))} />
      <JsonLd data={iosInstallHowToJsonLd("es")} />
      <IosGuideContent />
    </>
  );
}
