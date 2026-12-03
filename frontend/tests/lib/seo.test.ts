import { describe, expect, it } from "vitest";
import { KO_ONLY_PAGES, koOnlyPageMetadata, pageMetadata } from "@/lib/seo";
import {
  breadcrumbJsonLd,
  paceCalculatorJsonLd,
  softwareApplicationJsonLd,
} from "@/lib/structuredData";
import { PLAY_STORE_URL } from "@/lib/appLinks";
import { translations } from "@/lib/i18n/translations";

describe("SEO metadata", () => {
  it("keeps the Korean home canonical on the home page only", () => {
    expect(pageMetadata("home", "ko").alternates).toMatchObject({
      canonical: "/",
    });
  });

  it("points x-default at the Korean version", () => {
    expect(pageMetadata("guides", "en").alternates?.languages).toMatchObject({
      ko: "/guides",
      en: "/en/guides",
      "x-default": "/guides",
    });
  });

  it("localizes Twitter tags per page and language", () => {
    const en = pageMetadata("paceCalculator", "en");
    expect(en.twitter).toMatchObject({
      title: en.openGraph?.title,
      description: en.description,
    });
    expect(en.description).not.toBe(pageMetadata("paceCalculator", "ko").description);
  });

  it("gives guide articles their own canonical, Open Graph URL and title", () => {
    const app = koOnlyPageMetadata("guideApp");
    expect(app.alternates).toEqual({ canonical: "/guides/app" });
    expect(app.openGraph).toMatchObject({ url: "/guides/app" });
    expect(app.title).not.toBe(koOnlyPageMetadata("guideIos").title);
  });

  it("has unique titles across Korean-only pages", () => {
    const titles = Object.values(KO_ONLY_PAGES).map((p) => p.title);
    expect(new Set(titles).size).toBe(titles.length);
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
