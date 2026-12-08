import { getAppUrl } from "@/lib/appUrl";
import { PLAY_STORE_URL } from "@/lib/appLinks";
import { translations, type Locale } from "@/lib/i18n/translations";
import { LOCALES } from "@/lib/i18n/localeEntry";
import { localizedPath, pageCopy } from "@/lib/seo";

/**
 * 구조화 데이터(JSON-LD) 빌더. 검색엔진·AI가 "RunRace = 이 사이트 = 이 Play 스토어 앱"을
 * 한 엔터티로 묶도록 Organization·WebSite·SoftwareApplication이 같은 @id로 서로를 가리킨다.
 * 문구는 메타데이터(seo.ts)·번역 사전과 같은 원문을 써서 화면·메타·JSON-LD가 어긋나지 않게 한다.
 */

const SCHEMA = "https://schema.org";

const APP_URL = getAppUrl();
const ORGANIZATION_ID = `${APP_URL}/#organization`;
const WEBSITE_ID = `${APP_URL}/#website`;

/** 지원 언어 목록의 단일 출처(언어 선택기)에서 가져온다 — 언어를 추가하면 함께 반영된다. */
const SITE_LANGUAGES: Locale[] = LOCALES.map(({ code }) => code);

function absoluteUrl(path: string): string {
  return path === "/" ? `${APP_URL}/` : `${APP_URL}${path}`;
}

const FREE_OFFER = {
  "@type": "Offer",
  price: "0",
  // 전 지역 무료. schema.org가 price와 통화를 짝으로 요구한다 — 특정 국가 통화(KRW)를 박으면
  // "한국에서만 파는 앱"으로 읽히므로 국제 기준 통화를 쓴다.
  priceCurrency: "USD",
};

/** 모든 페이지 공통: 운영 주체와 사이트. 루트 layout에서 한 번 굽는다. */
export function siteJsonLd() {
  return {
    "@context": SCHEMA,
    "@graph": [
      {
        "@type": "Organization",
        "@id": ORGANIZATION_ID,
        name: "RunRace",
        url: `${APP_URL}/`,
        logo: `${APP_URL}/icons/icon-512.webp`,
        sameAs: [PLAY_STORE_URL],
      },
      {
        "@type": "WebSite",
        "@id": WEBSITE_ID,
        name: "RunRace",
        url: `${APP_URL}/`,
        inLanguage: SITE_LANGUAGES,
        publisher: { "@id": ORGANIZATION_ID },
      },
    ],
  };
}

/** 언어별 홈: 앱 자체. 설명은 그 언어 홈의 meta description과 같다. */
export function softwareApplicationJsonLd(locale: Locale) {
  const { description } = pageCopy("home", locale);
  return {
    "@context": SCHEMA,
    "@type": "SoftwareApplication",
    "@id": `${APP_URL}/#app`,
    name: "RunRace",
    url: absoluteUrl(localizedPath("home", locale)),
    description,
    inLanguage: locale,
    applicationCategory: "HealthApplication",
    // Android 앱(Play 스토어) + 웹. iPhone은 App Store 앱 없이 Safari 홈 화면 추가로 웹을 쓴다.
    operatingSystem: "Android, Web",
    downloadUrl: PLAY_STORE_URL,
    installUrl: PLAY_STORE_URL,
    offers: FREE_OFFER,
    publisher: { "@id": ORGANIZATION_ID },
  };
}

export type Crumb = { name: string; path: string };

/** 홈 → … → 현재 페이지. 홈 이름과 경로는 그 언어 버전을 쓴다. */
export function breadcrumbJsonLd(locale: Locale, trail: Crumb[]) {
  const items: Crumb[] = [
    { name: translations[locale].nav_home, path: localizedPath("home", locale) },
    ...trail,
  ];
  return {
    "@context": SCHEMA,
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

/** 페이스 계산기: 브라우저에서 쓰는 무료 도구 + 화면 하단 FAQ와 같은 문답. */
export function paceCalculatorJsonLd(locale: Locale) {
  const t = translations[locale];
  const { title, description } = pageCopy("paceCalculator", locale);
  const url = absoluteUrl(localizedPath("paceCalculator", locale));
  return {
    "@context": SCHEMA,
    "@graph": [
      {
        "@type": "WebApplication",
        name: title,
        url,
        description,
        inLanguage: locale,
        applicationCategory: "SportsApplication",
        operatingSystem: "Any",
        browserRequirements: "Requires JavaScript",
        offers: FREE_OFFER,
        publisher: { "@id": ORGANIZATION_ID },
      },
      {
        "@type": "FAQPage",
        inLanguage: locale,
        mainEntity: t.pace_faq.map(({ q, a }) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: a },
        })),
      },
    ],
  };
}

/** iPhone 가이드: 홈 화면 추가 절차. 화면의 단계 목록과 같은 문구다(페이지 언어). */
export function iosInstallHowToJsonLd(locale: Locale) {
  const t = translations[locale];
  return {
    "@context": SCHEMA,
    "@type": "HowTo",
    name: t.guide_ios_howto_name,
    description: t.guide_ios_intro,
    inLanguage: locale,
    url: absoluteUrl(localizedPath("guideIos", locale)),
    step: t.guide_ios_install_steps.map((text, i) => ({
      "@type": "HowToStep",
      position: i + 1,
      text,
    })),
  };
}
