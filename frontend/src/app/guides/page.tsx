import { JsonLd } from "@/app/_components/JsonLd";
import GuidesIndexContent from "./_components/GuidesIndexContent";
import { crumbs } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export default function GuidesPage() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", crumbs("guides", "ko"))} />
      <GuidesIndexContent />
    </>
  );
}
