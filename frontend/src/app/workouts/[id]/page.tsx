import type { Metadata } from "next";
import { Suspense } from "react";
import WorkoutDetailContent from "../_components/WorkoutDetailContent";
import { workoutStaticParamIds } from "@/lib/workoutRoute";
import { defaultShareMetadata } from "@/lib/seo";

export function generateStaticParams() {
  return workoutStaticParamIds();
}

export function generateMetadata(): Metadata {
  return defaultShareMetadata();
}

export default function WorkoutDetailPage() {
  return (
    <Suspense fallback={null}>
      <WorkoutDetailContent />
    </Suspense>
  );
}
