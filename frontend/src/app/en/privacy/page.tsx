import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import PrivacyPage from "@/app/privacy/page";
import { pageMetadata } from "@/lib/seo";
import { privacyCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("privacy", "en");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("en", privacyCrumbs("en"))} />
      <PrivacyPage />
    </>
  );
}
