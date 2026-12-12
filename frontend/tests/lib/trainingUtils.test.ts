import { afterEach, describe, expect, it, vi } from "vitest";
import { formatRecordTime, isRetestDue, parseTime, sessionLabel } from "@/app/training/trainingUtils";
import { translations } from "@/lib/i18n/translations";
import { subTDayLimits, weeklyPlan, type NsmVolumeBand } from "@/lib/nsm";

describe("race time input", () => {
  it.each([
    ["22:00", 1320],
    ["2200", 1320],
    ["105:30", 6330],
    ["1:45:30", 6330],
    [" 1:45:30 ", 6330],
    ["7:00:59", 25259],
  ])("parses %s as %d seconds", (value, seconds) => {
    expect(parseTime(value)).toBe(seconds);
    expect(parseTime(formatRecordTime(seconds))).toBe(seconds);
  });

  it.each(["12", "1:3:30", "1:60:30", "1:45:60", "22:60", "1:45:300", "1:45:30abc", "421:00", "7:01:00"])(
    "rejects malformed or out-of-range time %s",
    (value) => expect(parseTime(value)).toBeNull(),
  );
});

describe("training plan presentation", () => {
  afterEach(() => vi.useRealTimers());

  it("marks a retest due 28 days after assessment", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T01:00:00Z"));
    expect(isRetestDue("2026-11-14T01:00:00Z")).toBe(true);
    expect(isRetestDue("2026-11-14T01:00:01Z")).toBe(false);
    expect(isRetestDue(undefined)).toBe(false);
  });

  it.each(Object.entries(translations))("localizes limits and session details in %s", (locale, t) => {
    const bands: [NsmVolumeBand | undefined, RegExp][] = [
      [0, /1/], [1, /1\D+2/], [2, /2/], [3, /2\D+3/], [4, /2\D+3/], [undefined, /2\D+3/],
    ];
    for (const [band, expected] of bands) {
      const { min, max } = subTDayLimits(band);
      const label = t.nsm_subt_days_label(min, max);
      expect(label).toMatch(expected);
      expect(label.match(/\d+/g)).toEqual(min === max ? [String(min)] : [String(min), String(max)]);
    }

    const sessions = weeklyPlan(280, [1], 0);
    expect(sessionLabel(sessions[1], t, locale, "km").sub).toContain(`4'40"/km`);
    expect(sessionLabel(sessions[1], t, locale, "mi").sub).toContain(`7'31"/mi`);
    expect(sessionLabel(sessions[0], t, locale, "km")).toEqual({ title: t.nsm_easy_title, sub: t.nsm_easy_sub });
    expect(sessionLabel(sessions[6], t, locale, "km")).toEqual({ title: t.nsm_longrun_title, sub: t.nsm_longrun_sub });
    expect(t.nsm_easy_sub).not.toBe(t.nsm_longrun_sub);
  });
});
