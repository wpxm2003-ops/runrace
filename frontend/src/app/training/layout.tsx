import type { Metadata } from "next";
import { koOnlyPageMetadata } from "@/lib/seo";

export const metadata: Metadata = koOnlyPageMetadata("training");

export default function TrainingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
