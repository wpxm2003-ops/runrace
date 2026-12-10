import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHARE_DESCRIPTION,
  defaultShareMetadata,
  pageCopy,
  pageMetadata,
  seoHref,
  type SeoPage,
} from "@/lib/seo";
import { LOCALES } from "@/lib/i18n/translations";
import {
  breadcrumbJsonLd,
  guideArticleJsonLd,
  nsmCoachJsonLd,
  paceCalculatorJsonLd,
  softwareApplicationJsonLd,
} from "@/lib/structuredData";
import { nsmFaq } from "@/lib/nsmGuides/faq";
import { PLAY_STORE_URL } from "@/lib/appLinks";
import { translations, type Locale } from "@/lib/i18n/translations";
import { crumbs, type CrumbPage } from "@/lib/seoPages";
import type { Crumb } from "@/lib/structuredData";

describe("SEO metadata", () => {
  it("keeps the Korean home canonical on the home page only", () => {
    expect(pageMetadata("home", "ko").alternates).toMatchObject({
      canonical: "/",
    });
  });

  it("points x-default at the English version", () => {
    expect(pageMetadata("guides", "en").alternates?.languages).toMatchObject({
      ko: "/guides",
      en: "/en/guides",
      "x-default": "/en/guides",
    });
    expect(pageMetadata("home", "ko").alternates?.languages).toMatchObject({ "x-default": "/en" });
  });

  it("keeps Korean public metadata in Korean", () => {
    const ko = pageMetadata("home", "ko");
    expect(ko.description).toMatch(/[가-힣]/);
    expect(ko.description).toContain("크루");
    expect(ko.description).not.toMatch(/Run, race/);
    expect(pageCopy("home", "ko").title).toMatch(/[가-힣]/);
  });

  it("does not promise crews outside Korean (crews are Korean-only)", () => {
    const crewWords = /crew|equipo|クルー|跑团/i;
    const pages: SeoPage[] = [
      "home", "guides", "privacy", "paceCalculator", "tools", "treadmillPace", "training", "guideApp", "guideIos",
      "guideNsm", "guideThreshold",
    ];
    for (const code of ["en", "es", "ja", "zh"] as const) {
      for (const page of pages) {
        const { title, description } = pageCopy(page, code);
        expect(`${title} ${description}`, `${code}/${page}`).not.toMatch(crewWords);
      }
    }
  });

  it("writes the dynamic share description in Korean and English", () => {
    expect(DEFAULT_SHARE_DESCRIPTION).toMatch(/[가-힣]/);
    expect(DEFAULT_SHARE_DESCRIPTION).toMatch(/Run, race/);
    expect(defaultShareMetadata().openGraph).toMatchObject({ description: DEFAULT_SHARE_DESCRIPTION });
  });

  it("localizes Twitter tags per page and language", () => {
    const en = pageMetadata("paceCalculator", "en");
    expect(en.twitter).toMatchObject({
      title: en.openGraph?.title,
      description: en.description,
    });
    expect(en.description).not.toBe(pageMetadata("paceCalculator", "ko").description);
  });

  it("gives guide articles their own canonical, hreflang and title in every language", () => {
    const app = pageMetadata("guideApp", "ja");
    expect(app.alternates).toMatchObject({ canonical: "/ja/guides/app" });
    expect(app.alternates?.languages).toMatchObject({ ko: "/guides/app", en: "/en/guides/app" });
    expect(app.openGraph).toMatchObject({ url: "/ja/guides/app" });
    expect(app.title).not.toBe(pageMetadata("guideIos", "ja").title);
  });

  it("has unique titles across pages in each language", () => {
    const pages: SeoPage[] = [
      "home", "guides", "privacy", "paceCalculator", "tools", "treadmillPace", "training", "guideApp", "guideIos",
      "guideNsm", "guideThreshold",
    ];
    for (const { code } of LOCALES) {
      const titles = pages.map((p) => String(pageMetadata(p, code).title));
      expect(new Set(titles).size, code).toBe(titles.length);
    }
  });

  it("links public pages to the same-language copy and leaves app screens alone", () => {
    expect(seoHref("/guides/app", "en")).toBe("/en/guides/app");
    expect(seoHref("/", "es")).toBe("/es");
    expect(seoHref("/challenges", "en")).toBe("/challenges");
    expect(seoHref("/tools", "ko")).toBe("/tools");
  });
});

describe("structured data", () => {
  it("describes the app in the page language with the Play Store download", () => {
    const en = softwareApplicationJsonLd("en");
    expect(en).toMatchObject({ inLanguage: "en", downloadUrl: PLAY_STORE_URL });
    expect(en.url.endsWith("/en")).toBe(true);
    expect(en.description).toBe(pageMetadata("home", "en").description);
  });

  it("mirrors the visible FAQ in the pace calculator FAQPage", () => {
    const graph = paceCalculatorJsonLd("ja")["@graph"];
    const faq = graph.find((n) => n["@type"] === "FAQPage") as {
      mainEntity: { name: string }[];
    };
    expect(faq.mainEntity.map((q) => q.name)).toEqual(
      translations.ja.pace_faq.map((f) => f.q),
    );
  });

  it("mirrors the visible NSM Coach FAQ in its FAQPage", () => {
    const graph = nsmCoachJsonLd("es")["@graph"];
    const faq = graph.find((n) => n["@type"] === "FAQPage") as {
      mainEntity: { name: string; acceptedAnswer: { text: string } }[];
    };
    const visible = nsmFaq("es").items;
    expect(faq.mainEntity.map((q) => q.name)).toEqual(visible.map((f) => f.q));
    expect(faq.mainEntity.map((q) => q.acceptedAnswer.text)).toEqual(visible.map((f) => f.a));
  });

  it("describes NSM guides as articles with the page metadata", () => {
    const article = guideArticleJsonLd("guideThreshold", "ja");
    expect(article).toMatchObject({ "@type": "Article", inLanguage: "ja", headline: pageMetadata("guideThreshold", "ja").title });
    expect(article.url.endsWith("/ja/guides/threshold-pace")).toBe(true);
  });

  it("starts breadcrumbs at the localized home", () => {
    const crumbs = breadcrumbJsonLd("es", [{ name: "Guía", path: "/es/guides" }]);
    expect(crumbs.itemListElement[0]).toMatchObject({ position: 1, name: "Inicio" });
    expect(crumbs.itemListElement[0].item.endsWith("/es")).toBe(true);
    expect(crumbs.itemListElement[1]).toMatchObject({ position: 2, name: "Guía" });
  });

  it("keeps the same number of FAQ and intro entries in every language", () => {
    for (const t of Object.values(translations)) {
      expect(t.pace_faq).toHaveLength(translations.ko.pace_faq.length);
      expect(t.home_intro_features.map((f) => f.key)).toEqual(
        translations.ko.home_intro_features.map((f) => f.key),
      );
    }
  });
});

/**
 * 빵부스러기 출력 고정 — 현재 코드를 실행해 얻은 값을 그대로 적었다. 구현을 바꿔도 이 값은 바뀌면 안 된다.
 */
describe("breadcrumb crumbs", () => {
  const expected: Record<CrumbPage, Record<Locale, Crumb[]>> = {
    guides: {
      ko: [{ name: "이용 가이드", path: "/guides" }],
      en: [{ name: "User guide", path: "/en/guides" }],
      es: [{ name: "Guía de uso", path: "/es/guides" }],
      ja: [{ name: "利用ガイド", path: "/ja/guides" }],
      zh: [{ name: "使用指南", path: "/zh/guides" }],
    },
    privacy: {
      ko: [{ name: "개인정보처리방침", path: "/privacy" }],
      en: [{ name: "Privacy Policy", path: "/en/privacy" }],
      es: [{ name: "Política de privacidad", path: "/es/privacy" }],
      ja: [{ name: "プライバシーポリシー", path: "/ja/privacy" }],
      zh: [{ name: "隐私政策", path: "/zh/privacy" }],
    },
    tools: {
      ko: [{ name: "러닝 계산기", path: "/tools" }],
      en: [{ name: "Running Calculators", path: "/en/tools" }],
      es: [{ name: "Calculadoras de running", path: "/es/tools" }],
      ja: [{ name: "ランニング計算ツール", path: "/ja/tools" }],
      zh: [{ name: "跑步计算工具", path: "/zh/tools" }],
    },
    paceCalculator: {
      ko: [{ name: "러닝 계산기", path: "/tools" }, { name: "페이스 계산기", path: "/tools/pace-calculator" }],
      en: [{ name: "Running Calculators", path: "/en/tools" }, { name: "Pace Calculator", path: "/en/tools/pace-calculator" }],
      es: [{ name: "Calculadoras de running", path: "/es/tools" }, { name: "Calculadora de ritmo", path: "/es/tools/pace-calculator" }],
      ja: [{ name: "ランニング計算ツール", path: "/ja/tools" }, { name: "ペース計算機", path: "/ja/tools/pace-calculator" }],
      zh: [{ name: "跑步计算工具", path: "/zh/tools" }, { name: "配速计算器", path: "/zh/tools/pace-calculator" }],
    },
    treadmillPace: {
      ko: [{ name: "러닝 계산기", path: "/tools" }, { name: "트레드밀 속도 변환", path: "/tools/treadmill-pace" }],
      en: [{ name: "Running Calculators", path: "/en/tools" }, { name: "Treadmill Speed Converter", path: "/en/tools/treadmill-pace" }],
      es: [{ name: "Calculadoras de running", path: "/es/tools" }, { name: "Conversor de cinta de correr", path: "/es/tools/treadmill-pace" }],
      ja: [{ name: "ランニング計算ツール", path: "/ja/tools" }, { name: "トレッドミル速度変換", path: "/ja/tools/treadmill-pace" }],
      zh: [{ name: "跑步计算工具", path: "/zh/tools" }, { name: "跑步机速度换算", path: "/zh/tools/treadmill-pace" }],
    },
    training: {
      ko: [{ name: "NSM 코치", path: "/training" }],
      en: [{ name: "NSM Coach", path: "/en/training" }],
      es: [{ name: "Coach NSM", path: "/es/training" }],
      ja: [{ name: "NSMコーチ", path: "/ja/training" }],
      zh: [{ name: "NSM 教练", path: "/zh/training" }],
    },
    guideApp: {
      ko: [{ name: "이용 가이드", path: "/guides" }, { name: "RunRace 이용 가이드", path: "/guides/app" }],
      en: [{ name: "User guide", path: "/en/guides" }, { name: "RunRace guide", path: "/en/guides/app" }],
      es: [{ name: "Guía de uso", path: "/es/guides" }, { name: "Guía de RunRace", path: "/es/guides/app" }],
      ja: [{ name: "利用ガイド", path: "/ja/guides" }, { name: "RunRace 利用ガイド", path: "/ja/guides/app" }],
      zh: [{ name: "使用指南", path: "/zh/guides" }, { name: "RunRace 使用指南", path: "/zh/guides/app" }],
    },
    guideIos: {
      ko: [{ name: "이용 가이드", path: "/guides" }, { name: "iPhone 이용 가이드", path: "/guides/ios" }],
      en: [{ name: "User guide", path: "/en/guides" }, { name: "iPhone guide", path: "/en/guides/ios" }],
      es: [{ name: "Guía de uso", path: "/es/guides" }, { name: "Guía para iPhone", path: "/es/guides/ios" }],
      ja: [{ name: "利用ガイド", path: "/ja/guides" }, { name: "iPhone 利用ガイド", path: "/ja/guides/ios" }],
      zh: [{ name: "使用指南", path: "/zh/guides" }, { name: "iPhone 使用指南", path: "/zh/guides/ios" }],
    },
    guideNsm: {
      ko: [{ name: "이용 가이드", path: "/guides" }, { name: "노르웨이 싱글 메소드(NSM)란?", path: "/guides/norwegian-method" }],
      en: [{ name: "User guide", path: "/en/guides" }, { name: "What is the Norwegian Singles Method?", path: "/en/guides/norwegian-method" }],
      es: [{ name: "Guía de uso", path: "/es/guides" }, { name: "¿Qué es el método noruego de sesiones simples?", path: "/es/guides/norwegian-method" }],
      ja: [{ name: "利用ガイド", path: "/ja/guides" }, { name: "ノルウェー式シングル法（NSM）とは？", path: "/ja/guides/norwegian-method" }],
      zh: [{ name: "使用指南", path: "/zh/guides" }, { name: "什么是挪威单次训练法（NSM）？", path: "/zh/guides/norwegian-method" }],
    },
    guideThreshold: {
      ko: [{ name: "이용 가이드", path: "/guides" }, { name: "역치 페이스 계산법", path: "/guides/threshold-pace" }],
      en: [{ name: "User guide", path: "/en/guides" }, { name: "How to calculate threshold pace", path: "/en/guides/threshold-pace" }],
      es: [{ name: "Guía de uso", path: "/es/guides" }, { name: "Cómo calcular tu ritmo umbral", path: "/es/guides/threshold-pace" }],
      ja: [{ name: "利用ガイド", path: "/ja/guides" }, { name: "閾値ペースの計算方法", path: "/ja/guides/threshold-pace" }],
      zh: [{ name: "使用指南", path: "/zh/guides" }, { name: "阈值配速怎么算", path: "/zh/guides/threshold-pace" }],
    },
  };

  for (const [page, byLocale] of Object.entries(expected) as [CrumbPage, Record<Locale, Crumb[]>][]) {
    it.each(Object.entries(byLocale) as [Locale, Crumb[]][])(`${page} (%s)`, (locale, want) => {
      expect(crumbs(page, locale)).toStrictEqual(want);
    });
  }
});
