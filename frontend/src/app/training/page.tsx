import { JsonLd } from "@/app/_components/JsonLd";
import TrainingPageContent from "@/app/training/_components/TrainingPageContent";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd, nsmCoachJsonLd } from "@/lib/structuredData";

export default function Page() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", crumbs("training", "ko"))} />
      <JsonLd data={nsmCoachJsonLd("ko")} />
      <TrainingPageContent />
    </>
  );
}
