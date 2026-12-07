import { translations, type Locale } from "@/lib/i18n/translations";
import { localizedPath } from "@/lib/seo";
import type { Crumb } from "@/lib/structuredData";

/**
 * 공개 페이지의 빵부스러기(BreadcrumbList) 경로. 홈은 breadcrumbJsonLd가 앞에 붙인다.
 * 이름은 화면 제목과 같은 번역 문구를 쓴다. 모든 언어가 같은 구조다(계산기 목록·가이드 목록 아래).
 */
export function guidesCrumbs(locale: Locale): Crumb[] {
  return [{ name: translations[locale].guide_list_title, path: localizedPath("guides", locale) }];
}

export function privacyCrumbs(locale: Locale): Crumb[] {
  return [{ name: translations[locale].privacy_title, path: localizedPath("privacy", locale) }];
}

export function toolsCrumbs(locale: Locale): Crumb[] {
  return [{ name: translations[locale].tools_title, path: localizedPath("tools", locale) }];
}

export function paceCalculatorCrumbs(locale: Locale): Crumb[] {
  const t = translations[locale];
  return [...toolsCrumbs(locale), { name: t.tools_pace_card_title, path: localizedPath("paceCalculator", locale) }];
}

export function treadmillPaceCrumbs(locale: Locale): Crumb[] {
  const t = translations[locale];
  return [...toolsCrumbs(locale), { name: t.tools_tm_card_title, path: localizedPath("treadmillPace", locale) }];
}

export function trainingCrumbs(locale: Locale): Crumb[] {
  return [{ name: translations[locale].nsm_title, path: localizedPath("training", locale) }];
}

export function guideAppCrumbs(locale: Locale): Crumb[] {
  const t = translations[locale];
  return [...guidesCrumbs(locale), { name: t.guide_app_title, path: localizedPath("guideApp", locale) }];
}

export function guideIosCrumbs(locale: Locale): Crumb[] {
  const t = translations[locale];
  return [...guidesCrumbs(locale), { name: t.guide_ios_title, path: localizedPath("guideIos", locale) }];
}
