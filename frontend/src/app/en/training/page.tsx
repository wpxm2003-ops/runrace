import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import TrainingPageContent from "@/app/training/_components/TrainingPageContent";
import { pageMetadata } from "@/lib/seo";
import { trainingCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("training", "en");

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("en", trainingCrumbs("en"))} />
      <TrainingPageContent />
    </>
  );
}
