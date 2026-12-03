import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import { koOnlyPageMetadata } from "@/lib/seo";
import { KO_CRUMBS } from "@/lib/seoPages";
import { breadcrumbJsonLd, iosInstallHowToJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = koOnlyPageMetadata("guideIos");

export default function IosGuideLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd data={iosInstallHowToJsonLd()} />
      <JsonLd data={breadcrumbJsonLd("ko", KO_CRUMBS.guideIos)} />
      {children}
    </>
  );
}
