import { JsonLd } from "@/app/_components/JsonLd";
import TrainingPageContent from "./_components/TrainingPageContent";
import { KO_CRUMBS } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export default function TrainingPage() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", KO_CRUMBS.training)} />
      <TrainingPageContent />
    </>
  );
}
