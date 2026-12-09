import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { translations } from "@/lib/i18n/translations";

describe("NSM session guide reps", () => {
  it("counts reps with 회 in Korean and translates elsewhere", () => {
    expect(translations.ko.nsm_guide_reps(5)).toBe("5회");
    expect(translations.en.nsm_guide_reps(5)).toBe("5 reps of");
    expect(translations.en.nsm_guide_reps(1)).toBe("1 rep of");
    for (const [code, t] of Object.entries(translations)) {
      if (code === "ko") continue;
      expect(t.nsm_guide_reps(5), code).not.toMatch(/[가-힣]/);
      expect(t.login_inapp_copy_prompt, code).not.toMatch(/[가-힣]/);
      expect(t.indoor_field_image_preview_alt, code).not.toMatch(/[가-힣]/);
    }
  });
});

describe("Android tracking notification channel name", () => {
  const res = (path: string) =>
    readFileSync(fileURLToPath(new URL(`../../android/app/src/main/res/${path}`, import.meta.url)), "utf8");
  const channelName = (xml: string) =>
    /name="capacitor_background_geolocation_notification_channel_name">([^<]*)</.exec(xml)?.[1];

  it("defaults to English and keeps Korean in values-ko", () => {
    expect(channelName(res("values/strings.xml"))).toBe("Workout tracking");
    expect(channelName(res("values-ko/strings_tracking.xml"))).toBe("운동 기록");
  });

  it("is translated for the other app languages", () => {
    for (const locale of ["es", "ja", "zh"]) {
      const name = channelName(res(`values-${locale}/strings_tracking.xml`));
      expect(name, locale).toBeTruthy();
      expect(name, locale).not.toMatch(/[가-힣]/);
    }
  });

  it("keeps proper names untouched", () => {
    expect(res("values/strings.xml")).toContain('<string name="app_name">RunRace</string>');
  });
});
