import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import ToolsIndexContent from "./_components/ToolsIndexContent";
import { koOnlyPageMetadata } from "@/lib/seo";
import { KO_CRUMBS } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = koOnlyPageMetadata("tools");

export default function ToolsPage() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", KO_CRUMBS.tools)} />
      <ToolsIndexContent />
    </>
  );
}
