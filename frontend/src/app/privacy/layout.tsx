import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import { pageMetadata } from "@/lib/seo";
import { privacyCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("privacy", "ko");

export default function PrivacyLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", privacyCrumbs("ko"))} />
      {children}
    </>
  );
}
