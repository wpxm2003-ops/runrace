import { translations, type Locale, type Translations } from "@/lib/i18n/translations";
import { localizedPath, type SeoPage } from "@/lib/seo";
import type { Crumb } from "@/lib/structuredData";

/** 빵부스러기가 있는 공개 페이지 — 홈은 breadcrumbJsonLd가 앞에 붙이므로 제외한다. */
export type CrumbPage = Exclude<SeoPage, "home">;

/**
 * 공개 페이지의 빵부스러기(BreadcrumbList) 경로. 홈은 breadcrumbJsonLd가 앞에 붙인다.
 * 이름은 화면 제목과 같은 번역 문구를 쓴다. 모든 언어가 같은 구조다(계산기 목록·가이드 목록 아래).
 */
const CRUMB_PAGES: Record<CrumbPage, { title: (t: Translations) => string; parent?: CrumbPage }> = {
  guides: { title: (t) => t.guide_list_title },
  privacy: { title: (t) => t.privacy_title },
  tools: { title: (t) => t.tools_title },
  paceCalculator: { title: (t) => t.tools_pace_card_title, parent: "tools" },
  treadmillPace: { title: (t) => t.tools_tm_card_title, parent: "tools" },
  training: { title: (t) => t.nsm_title },
  guideApp: { title: (t) => t.guide_app_title, parent: "guides" },
  guideIos: { title: (t) => t.guide_ios_title, parent: "guides" },
  guideNsm: { title: (t) => t.guide_nsm_title, parent: "guides" },
  guideThreshold: { title: (t) => t.guide_threshold_title, parent: "guides" },
};

/** 상위 페이지부터 이 페이지까지의 빵부스러기. */
export function crumbs(page: CrumbPage, locale: Locale): Crumb[] {
  const { title, parent } = CRUMB_PAGES[page];
  const own: Crumb = { name: title(translations[locale]), path: localizedPath(page, locale) };
  return parent ? [...crumbs(parent, locale), own] : [own];
}
