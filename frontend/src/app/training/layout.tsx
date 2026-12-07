import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// /training/report도 이 레이아웃 아래라 같은 메타데이터를 쓴다(예전과 같음).
export const metadata: Metadata = pageMetadata("training", "ko");

export default function TrainingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
