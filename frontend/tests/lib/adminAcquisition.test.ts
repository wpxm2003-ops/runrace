import { describe, expect, it } from "vitest";
import type { AdminAcquisitionRow } from "@/lib/api/admin";
import { acquisitionChannelLabel, acquisitionMediumLabel, firstWorkoutRateLabel } from "@/lib/adminAcquisition";
import { PLAY_STORE_URL, playStoreUrl } from "@/lib/appLinks";

const row = (over: Partial<AdminAcquisitionRow>): AdminAcquisitionRow => ({
  kind: "source",
  source: "blind",
  medium: "community",
  signups: 3,
  firstWorkout7d: 2,
  eligible: 2,
  firstWorkout7dEligible: 1,
  ...over,
});

describe("가입 경로 표 표시", () => {
  it("경로 종류별 이름", () => {
    expect(acquisitionChannelLabel(row({}))).toBe("blind");
    expect(acquisitionChannelLabel(row({ kind: "referral", source: "google.com", medium: null }))).toBe(
      "google.com (링크 유입)",
    );
    expect(acquisitionChannelLabel(row({ kind: "direct", source: null, medium: null }))).toBe("직접 유입");
    expect(acquisitionChannelLabel(row({ kind: "unreported", source: null, medium: null }))).toBe("기록 없음");
  });

  it("매체 칸", () => {
    expect(acquisitionMediumLabel(row({}))).toBe("community");
    expect(acquisitionMediumLabel(row({ medium: null }))).toBe("-");
    expect(acquisitionMediumLabel(row({ kind: "referral", source: "google.com", medium: null }))).toBe("referral");
  });

  it("비율은 7일 지난 가입자 기준이고, 없으면 null(0%로 보이지 않게)", () => {
    expect(firstWorkoutRateLabel(row({}))).toBe("50% (1/2)");
    expect(firstWorkoutRateLabel(row({ eligible: 0, firstWorkout7dEligible: 0 }))).toBeNull();
  });
});

describe("Play 스토어 링크 꼬리표", () => {
  it("referrer에 utm_source·utm_medium을 한 번 인코딩해 붙인다", () => {
    const url = playStoreUrl("home_intro");
    expect(url).toBe(`${PLAY_STORE_URL}&referrer=utm_source%3Drunrace_web%26utm_medium%3Dhome_intro`);
    expect(new URL(url).searchParams.get("referrer")).toBe("utm_source=runrace_web&utm_medium=home_intro");
    expect(new URL(url).searchParams.get("id")).toBe("com.runrace.app");
  });
});
