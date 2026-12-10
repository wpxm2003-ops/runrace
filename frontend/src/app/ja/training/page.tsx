import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import TrainingPageContent from "@/app/training/_components/TrainingPageContent";
import { pageMetadata } from "@/lib/seo";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, nsmCoachJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("training", "ja");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ja", crumbs("training", "ja"))} />
      <JsonLd data={nsmCoachJsonLd("ja")} />
      <TrainingPageContent />
    </>
  );
}
