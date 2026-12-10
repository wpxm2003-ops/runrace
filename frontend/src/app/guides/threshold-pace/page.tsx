import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import ThresholdPaceArticle from "@/app/guides/_components/ThresholdPaceArticle";
import { pageMetadata } from "@/lib/seo";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, guideArticleJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guideThreshold", "ko");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", crumbs("guideThreshold", "ko"))} />
      <JsonLd data={guideArticleJsonLd("guideThreshold", "ko")} />
      <ThresholdPaceArticle />
    </>
  );
}
