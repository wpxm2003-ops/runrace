import { describe, expect, it } from "vitest";
import { ERROR_BOUNDARY_TEXT, pickErrorBoundaryLocale } from "@/lib/errorBoundaryText";

describe("error boundary text", () => {
  it("prefers the saved language", () => {
    expect(pickErrorBoundaryLocale("ko", ["en-US"])).toBe("ko");
    expect(pickErrorBoundaryLocale("ja", ["ko-KR"])).toBe("ja");
  });

  it("falls back to the first supported device language", () => {
    expect(pickErrorBoundaryLocale(null, ["ko-KR", "en-US"])).toBe("ko");
    expect(pickErrorBoundaryLocale(null, ["fr-FR", "es-ES"])).toBe("es");
    expect(pickErrorBoundaryLocale("xx", ["zh_CN"])).toBe("zh");
  });

  it("uses English when nothing matches", () => {
    expect(pickErrorBoundaryLocale(null, ["de-DE", "fr"])).toBe("en");
    expect(pickErrorBoundaryLocale(undefined, [undefined])).toBe("en");
  });

  it("shows one language per screen", () => {
    expect(ERROR_BOUNDARY_TEXT.ko.title).toBe("문제가 발생했어요");
    for (const [code, text] of Object.entries(ERROR_BOUNDARY_TEXT)) {
      if (code === "ko") continue;
      expect(Object.values(text).join(" "), code).not.toMatch(/[가-힣]/);
    }
  });
});
