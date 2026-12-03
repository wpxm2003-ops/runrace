import type { MetadataRoute } from "next";
import { getAppUrl } from "@/lib/appUrl";
import {
  KO_ONLY_PAGES,
  PREFIXED_LOCALES,
  localizedPath,
  type KoOnlyPage,
  type SeoPage,
} from "@/lib/seo";

// output: "export"에서는 메타데이터 라우트도 정적 생성임을 명시해야 한다.
export const dynamic = "force-static";

/**
 * 페이지 내용이 마지막으로 바뀐 날(YYYY-MM-DD). 빌드 시각을 쓰지 않는 이유: 배포마다 모든 URL의
 * lastmod가 바뀌면 검색엔진이 이 값을 믿지 않게 된다. 페이지 문구·기능을 바꾸면 그 줄만 갱신한다.
 * 언어별 사본은 같은 날짜를 쓴다(번역은 함께 바뀐다).
 */
const UPDATED_AT = "2026-12-03";

/** 언어별 페이지가 존재하는 공개 페이지 — 접두사 URL도 함께 싣는다. */
const LOCALIZED: { page: SeoPage; priority: number; lastModified: string }[] = [
  { page: "home", priority: 1, lastModified: UPDATED_AT },
  { page: "paceCalculator", priority: 0.9, lastModified: UPDATED_AT },
  { page: "guides", priority: 0.6, lastModified: UPDATED_AT },
  { page: "privacy", priority: 0.2, lastModified: UPDATED_AT },
];

/** 한국어만 있는 공개 페이지. */
const KO_ONLY: { page: KoOnlyPage; priority: number; lastModified: string }[] = [
  { page: "tools", priority: 0.9, lastModified: UPDATED_AT },
  { page: "treadmillPace", priority: 0.9, lastModified: UPDATED_AT },
  { page: "training", priority: 0.9, lastModified: UPDATED_AT },
  { page: "guideApp", priority: 0.6, lastModified: UPDATED_AT },
  { page: "guideIos", priority: 0.6, lastModified: UPDATED_AT },
];

/** 검색엔진에 노출할 공개 페이지 목록. 로그인 필수 앱 화면은 넣지 않는다. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = getAppUrl();
  const absolute = (path: string) => (path === "/" ? base : `${base}${path}`);

  return [
    ...LOCALIZED.flatMap(({ page, priority, lastModified }) => [
      { url: absolute(localizedPath(page, "ko")), lastModified, priority },
      ...PREFIXED_LOCALES.map((locale) => ({
        url: absolute(localizedPath(page, locale)),
        lastModified,
        // 언어별 페이지는 대표 언어보다 약간 낮게 — 같은 값이면 색인 우선순위 신호가 흐려진다.
        priority: Math.max(0.1, priority - 0.1),
      })),
    ]),
    ...KO_ONLY.map(({ page, priority, lastModified }) => ({
      url: absolute(KO_ONLY_PAGES[page].path),
      lastModified,
      priority,
    })),
  ];
}
