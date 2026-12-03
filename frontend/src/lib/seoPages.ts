import { translations, type Locale } from "@/lib/i18n/translations";
import { KO_ONLY_PAGES, localizedPath } from "@/lib/seo";
import type { Crumb } from "@/lib/structuredData";

/**
 * 공개 페이지의 빵부스러기(BreadcrumbList) 경로. 홈은 breadcrumbJsonLd가 앞에 붙인다.
 * 이름은 화면 제목과 같은 번역 문구를 쓴다.
 */
export function guidesCrumbs(locale: Locale): Crumb[] {
  return [{ name: translations[locale].guide_list_title, path: localizedPath("guides", locale) }];
}

export function privacyCrumbs(locale: Locale): Crumb[] {
  return [{ name: translations[locale].privacy_title, path: localizedPath("privacy", locale) }];
}

/** 한국어는 /tools 목록을 거치고, 언어별 사본은 목록 페이지가 없어 홈 바로 아래다. */
export function paceCalculatorCrumbs(locale: Locale): Crumb[] {
  const t = translations[locale];
  const calculator = { name: t.tools_pace_card_title, path: localizedPath("paceCalculator", locale) };
  return locale === "ko"
    ? [{ name: t.tools_title, path: KO_ONLY_PAGES.tools.path }, calculator]
    : [calculator];
}

const ko = translations.ko;

export const KO_CRUMBS = {
  tools: [{ name: ko.tools_title, path: KO_ONLY_PAGES.tools.path }],
  treadmillPace: [
    { name: ko.tools_title, path: KO_ONLY_PAGES.tools.path },
    { name: ko.tools_tm_card_title, path: KO_ONLY_PAGES.treadmillPace.path },
  ],
  training: [{ name: ko.nsm_title, path: KO_ONLY_PAGES.training.path }],
  guideApp: [...guidesCrumbs("ko"), { name: ko.guide_app_title, path: KO_ONLY_PAGES.guideApp.path }],
  guideIos: [...guidesCrumbs("ko"), { name: ko.guide_ios_title, path: KO_ONLY_PAGES.guideIos.path }],
} satisfies Record<string, Crumb[]>;
