import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import TrainingPageContent from "@/app/training/_components/TrainingPageContent";
import { pageMetadata } from "@/lib/seo";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, nsmCoachJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("training", "es");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("es", crumbs("training", "es"))} />
      <JsonLd data={nsmCoachJsonLd("es")} />
      <TrainingPageContent />
    </>
  );
}
