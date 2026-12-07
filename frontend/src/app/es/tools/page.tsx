import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import ToolsIndexContent from "@/app/tools/_components/ToolsIndexContent";
import { pageMetadata } from "@/lib/seo";
import { toolsCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("tools", "es");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("es", toolsCrumbs("es"))} />
      <ToolsIndexContent />
    </>
  );
}
