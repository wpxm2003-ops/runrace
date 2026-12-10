import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/translations";
import { NSM_BAND_CONFIG, formatPaceSec } from "@/lib/nsm";
import { nsmFaq } from "@/lib/nsmGuides/faq";
import { NORWEGIAN_METHOD } from "@/lib/nsmGuides/norwegianMethod";
import { EXAMPLE_BAND, EXAMPLE_SUBT_DAYS, formatRaceTime, subTKindSummaries, subTPaces } from "@/lib/nsmGuides/paces";
import { THRESHOLD_PACE } from "@/lib/nsmGuides/thresholdPace";

describe("NSM guide numbers", () => {
  it("matches the NSM Coach paces for a 45:00 10K", () => {
    const p = subTPaces(10_000, 45 * 60);
    expect(formatPaceSec(p.threshold)).toBe(`4'37"`);
    expect([p.short, p.medium, p.long].map((s) => formatPaceSec(s.targetPaceSec ?? 0))).toEqual([
      `4'37"`,
      `4'45"`,
      `4'52"`,
    ]);
    expect([p.short, p.medium, p.long].map((s) => s.repAmount)).toEqual([3, 6, 10]);
  });

  it("summarises rep length, offset and rest range across volume bands", () => {
    expect(subTKindSummaries()).toEqual([
      { minutes: 3, offsetSec: 0, restMinSec: 60, restMaxSec: 60 },
      { minutes: 6, offsetSec: 8, restMinSec: 60, restMaxSec: 90 },
      { minutes: 10, offsetSec: 15, restMinSec: 120, restMaxSec: 120 },
    ]);
  });

  it("formats race times like the coach input", () => {
    expect(formatRaceTime(50 * 60)).toBe("50:00");
    expect(formatRaceTime(85 * 60)).toBe("1:25:00");
    expect(formatRaceTime(18 * 60 + 5)).toBe("18:05");
  });

  it("uses a sample week the coach can actually build", () => {
    const { minSubTDays, maxSubTDays } = NSM_BAND_CONFIG[EXAMPLE_BAND];
    expect(EXAMPLE_SUBT_DAYS.length).toBeGreaterThanOrEqual(minSubTDays);
    expect(EXAMPLE_SUBT_DAYS.length).toBeLessThanOrEqual(maxSubTDays);
  });

  // FAQ "주 몇 번" 답(3시간 미만 1번 / 3~4시간 1~2번 / 4~5시간 2번 / 5시간 이상 2~3번)은 손으로 쓴 문구다.
  // 밴드 설정이 바뀌면 이 테스트가 깨져 문구도 함께 고치게 한다.
  it("keeps the FAQ sessions-per-week answer in line with the band config", () => {
    expect(Object.values(NSM_BAND_CONFIG).map((c) => [c.minSubTDays, c.maxSubTDays])).toEqual([
      [1, 1],
      [1, 2],
      [2, 2],
      [2, 3],
      [2, 3],
    ]);
  });
});

describe("NSM guide copy", () => {
  it("has the same structure in every language", () => {
    const shape = (code: keyof typeof NORWEGIAN_METHOD) => ({
      sections: NORWEGIAN_METHOD[code].sections.map((s) => [s.paragraphs?.length, s.bullets?.length]),
      more: NORWEGIAN_METHOD[code].more.map((s) => [s.paragraphs?.length, s.bullets?.length]),
      method: THRESHOLD_PACE[code].method.paragraphs?.length,
      tips: THRESHOLD_PACE[code].tips.bullets?.length,
      faq: nsmFaq(code).items.length,
    });
    for (const { code } of LOCALES) {
      expect(shape(code), code).toEqual(shape("ko"));
    }
  });

  it("fills the FAQ example with the coach's threshold for a 50:00 10K", () => {
    const threshold = formatPaceSec(subTPaces(10_000, 50 * 60).threshold);
    for (const { code } of LOCALES) {
      const answers = nsmFaq(code).items.map((i) => i.a).join(" ");
      expect(answers, code).toContain("50:00");
      expect(answers, code).toContain(threshold);
    }
  });
});
