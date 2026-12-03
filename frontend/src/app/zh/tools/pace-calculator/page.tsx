import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import PaceCalculatorContent from "@/app/tools/_components/PaceCalculatorContent";
import { pageMetadata } from "@/lib/seo";
import { paceCalculatorCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, paceCalculatorJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("paceCalculator", "zh");

export default function Page() {
  return (
    <>
      <JsonLd data={paceCalculatorJsonLd("zh")} />
      <JsonLd data={breadcrumbJsonLd("zh", paceCalculatorCrumbs("zh"))} />
      <PaceCalculatorContent />
    </>
  );
}
