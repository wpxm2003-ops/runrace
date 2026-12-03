import type { Metadata } from "next";
import HomeContent from "@/app/_components/HomeContent";
import { JsonLd } from "@/app/_components/JsonLd";
import { pageMetadata } from "@/lib/seo";
import { softwareApplicationJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("home", "zh");

export default function Page() {
  return (
    <>
      <JsonLd data={softwareApplicationJsonLd("zh")} />
      <HomeContent />
    </>
  );
}
