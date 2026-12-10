import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import NorwegianMethodArticle from "@/app/guides/_components/NorwegianMethodArticle";
import { pageMetadata } from "@/lib/seo";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, guideArticleJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("guideNsm", "ko");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", crumbs("guideNsm", "ko"))} />
      <JsonLd data={guideArticleJsonLd("guideNsm", "ko")} />
      <NorwegianMethodArticle />
    </>
  );
}
