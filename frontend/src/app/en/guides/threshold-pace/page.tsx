import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import ThresholdPaceArticle from "@/app/guides/_components/ThresholdPaceArticle";
import { pageMetadata } from "@/lib/seo";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, guideArticleJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guideThreshold", "en");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("en", crumbs("guideThreshold", "en"))} />
      <JsonLd data={guideArticleJsonLd("guideThreshold", "en")} />
      <ThresholdPaceArticle />
    </>
  );
}
