import { describe, expect, it } from "vitest";
import { ERROR_BOUNDARY_TEXT, pickErrorBoundaryLocale } from "@/lib/errorBoundaryText";

type FakeOptions = {
  path?: string;
  search?: string;
  htmlLang?: string;
  pending?: boolean;
  stored?: string | null;
  context?: string | null;
  languages?: string[];
};

function fakeBrowser(o: FakeOptions) {
  const storage = (value: string | null | undefined) =>
    ({ getItem: () => value ?? null }) as unknown as Storage;
  return {
    location: { pathname: o.path ?? "/", search: o.search ?? "" } as Location,
    localStorage: storage(o.stored),
    sessionStorage: storage(o.context),
    navigator: { languages: o.languages ?? [], language: o.languages?.[0] ?? "" } as unknown as Navigator,
    document: {
      documentElement: {
        lang: o.htmlLang ?? "ko",
        hasAttribute: (name: string) => name === "data-locale-pending" && (o.pending ?? true),
      },
    } as unknown as Document,
  };
}

describe("error boundary text", () => {
  it("follows the language the screen has already settled on", () => {
    expect(pickErrorBoundaryLocale(fakeBrowser({ htmlLang: "ja", pending: false, languages: ["en-US"] }))).toBe("ja");
  });

  it("uses the same entry rules as the screen before the language settles", () => {
    expect(pickErrorBoundaryLocale(fakeBrowser({ path: "/ja/tools", languages: ["en-US"] }))).toBe("ja");
    expect(pickErrorBoundaryLocale(fakeBrowser({ search: "?lang=es", languages: ["en-US"] }))).toBe("es");
    expect(pickErrorBoundaryLocale(fakeBrowser({ context: "zh", languages: ["en-US"] }))).toBe("zh");
    expect(pickErrorBoundaryLocale(fakeBrowser({ stored: "ko", languages: ["en-US"] }))).toBe("ko");
    expect(pickErrorBoundaryLocale(fakeBrowser({ languages: ["fr-FR", "es-ES"] }))).toBe("es");
  });

  it("uses English when nothing matches", () => {
    expect(pickErrorBoundaryLocale(fakeBrowser({ languages: ["de-DE", "fr"] }))).toBe("en");
  });

  it("shows one language per screen", () => {
    expect(ERROR_BOUNDARY_TEXT.ko.title).toBe("문제가 발생했어요");
    for (const [code, text] of Object.entries(ERROR_BOUNDARY_TEXT)) {
      if (code === "ko") continue;
      expect(Object.values(text).join(" "), code).not.toMatch(/[가-힣]/);
    }
  });
});
