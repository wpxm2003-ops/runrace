import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import IosGuideContent from "@/app/guides/_components/IosGuideContent";
import { pageMetadata } from "@/lib/seo";
import { guideIosCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, iosInstallHowToJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guideIos", "zh");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("zh", guideIosCrumbs("zh"))} />
      <JsonLd data={iosInstallHowToJsonLd("zh")} />
      <IosGuideContent />
    </>
  );
}
