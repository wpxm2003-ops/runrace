import { JsonLd } from "@/app/_components/JsonLd";
import GuidesIndexContent from "./_components/GuidesIndexContent";
import { guidesCrumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export default function GuidesPage() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", guidesCrumbs("ko"))} />
      <GuidesIndexContent />
    </>
  );
}
