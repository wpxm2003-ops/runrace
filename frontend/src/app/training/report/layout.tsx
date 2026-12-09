import type { Metadata } from "next";
import { DEFAULT_SHARE_DESCRIPTION, defaultShareMetadata } from "@/lib/seo";

/**
 * 성장 리포트(내 리포트·블록 공개 리포트)는 개인 기록이라 색인에서 제외한다. 부모 /training
 * layout의 제목·canonical·OG(NSM 코치 소개)를 그대로 물려받지 않도록 여기서 덮어쓴다.
 * robots.txt로 막지 않는 이유는 workouts layout과 같다(공유 미리보기 스크래퍼가 robots.txt를 따른다).
 */
// 공유 미리보기·탭 제목은 받는 사람의 언어를 알 수 없어 한국어와 영어를 함께 적는다.
const TITLE = "NSM 성장 리포트 · NSM Growth Report";

export const metadata: Metadata = {
  title: TITLE,
  description: DEFAULT_SHARE_DESCRIPTION,
  robots: { index: false },
  alternates: { canonical: null },
  ...defaultShareMetadata(),
  twitter: {
    card: "summary_large_image",
    title: "RunRace",
    description: DEFAULT_SHARE_DESCRIPTION,
    images: ["/og-image.png"],
  },
};

export default function TrainingReportLayout({ children }: { children: React.ReactNode }) {
  return children;
}
