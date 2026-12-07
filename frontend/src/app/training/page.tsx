import { JsonLd } from "@/app/_components/JsonLd";
import TrainingPageContent from "@/app/training/_components/TrainingPageContent";
import { trainingCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", trainingCrumbs("ko"))} />
      <TrainingPageContent />
    </>
  );
}
