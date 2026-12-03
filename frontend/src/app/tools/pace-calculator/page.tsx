import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import PaceCalculatorContent from "../_components/PaceCalculatorContent";
import { pageMetadata } from "@/lib/seo";
import { paceCalculatorCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, paceCalculatorJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = pageMetadata("paceCalculator", "ko");

export default function PaceCalculatorPage() {
  return (
    <>
      <JsonLd data={paceCalculatorJsonLd("ko")} />
      <JsonLd data={breadcrumbJsonLd("ko", paceCalculatorCrumbs("ko"))} />
      <PaceCalculatorContent />
    </>
  );
}
