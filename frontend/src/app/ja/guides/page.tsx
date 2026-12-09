import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import GuidesIndexContent from "@/app/guides/_components/GuidesIndexContent";
import { pageMetadata } from "@/lib/seo";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guides", "ja");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ja", crumbs("guides", "ja"))} />
      <GuidesIndexContent />
    </>
  );
}
