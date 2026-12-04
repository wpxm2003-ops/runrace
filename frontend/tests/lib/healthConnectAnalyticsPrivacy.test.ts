import { describe, expect, it } from "vitest";
import { redactPageLocation } from "@/lib/analytics";
import { pushTypeForAnalytics } from "@/lib/pushAnalytics";

describe("redactPageLocation", () => {
  it("운동 상세·공유 주소의 기록 ID를 지운다", () => {
    expect(redactPageLocation("https://runrace.co.kr/workouts/123")).toBe("https://runrace.co.kr/workouts/_");
    expect(redactPageLocation("https://runrace.co.kr/workouts/123/share?utm_source=x")).toBe(
      "https://runrace.co.kr/workouts/_/share?utm_source=x",
    );
    expect(redactPageLocation("http://localhost/en/workouts/9/share")).toBe("http://localhost/en/workouts/_/share");
  });

  it("다른 주소는 그대로 둔다", () => {
    expect(redactPageLocation("https://runrace.co.kr/challenges/5")).toBe("https://runrace.co.kr/challenges/5");
    expect(redactPageLocation("https://runrace.co.kr/workouts")).toBe("https://runrace.co.kr/workouts");
    expect(redactPageLocation("https://runrace.co.kr/workout/indoor")).toBe("https://runrace.co.kr/workout/indoor");
  });

  it("주소가 아니면 그대로 돌려준다", () => {
    expect(redactPageLocation("not a url")).toBe("not a url");
  });
});

describe("pushTypeForAnalytics", () => {
  it("가져온 운동의 승인 요청은 일반 승인 요청으로 합친다", () => {
    expect(pushTypeForAnalytics("workout.import_approval_request")).toBe("workout.approval_request");
  });

  it("나머지 종류는 그대로", () => {
    expect(pushTypeForAnalytics("workout.approval_request")).toBe("workout.approval_request");
    expect(pushTypeForAnalytics("race_workout")).toBe("race_workout");
  });
});
