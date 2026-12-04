import { describe, expect, it } from "vitest";
import { sanitizeAnalyticsUrl } from "@/lib/analytics";
import { pushTypeForAnalytics } from "@/lib/pushAnalytics";

describe("sanitizeAnalyticsUrl (GA4 page_location·page_referrer)", () => {
  it("운동 상세·공유 주소의 기록 ID를 지운다", () => {
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/workouts/123")).toBe("https://runrace.co.kr/workouts/_");
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/workouts/123/share")).toBe(
      "https://runrace.co.kr/workouts/_/share",
    );
    expect(sanitizeAnalyticsUrl("http://localhost/en/workouts/9/share")).toBe("http://localhost/en/workouts/_/share");
  });

  it("앱 .html 폴백 경로의 기록 ID도 지운다", () => {
    expect(sanitizeAnalyticsUrl("https://localhost/workouts/123.html")).toBe("https://localhost/workouts/_.html");
    expect(sanitizeAnalyticsUrl("https://localhost/workouts/123/share.html")).toBe(
      "https://localhost/workouts/_/share.html",
    );
  });

  it("로그인 복귀 경로 등 내부 경로를 담은 쿼리를 지운다", () => {
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/login?return=%2Fworkouts%2F123")).toBe(
      "https://runrace.co.kr/login",
    );
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/workouts/view?id=123&inv=9")).toBe(
      "https://runrace.co.kr/workouts/view",
    );
  });

  it("쿼리는 utm_source·utm_medium·utm_campaign만 남긴다", () => {
    expect(
      sanitizeAnalyticsUrl(
        "https://runrace.co.kr/?utm_source=kakao&return=%2Fworkouts%2F5&utm_medium=share&utm_campaign=x&id=5&utm_content=a&utm_term=b",
      ),
    ).toBe("https://runrace.co.kr/?utm_source=kakao&utm_medium=share&utm_campaign=x");
  });

  it("UTM 값에 경로나 숫자 ID가 있으면 버린다", () => {
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/?utm_campaign=%2Fworkouts%2F123&utm_source=kakao")).toBe(
      "https://runrace.co.kr/?utm_source=kakao",
    );
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/?utm_campaign=123")).toBe("https://runrace.co.kr/");
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/?utm_campaign=run_1234567")).toBe("https://runrace.co.kr/");
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/?utm_campaign=winter2026")).toBe(
      "https://runrace.co.kr/?utm_campaign=winter2026",
    );
  });

  it("프래그먼트를 지운다", () => {
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/my/settings#health-connect")).toBe(
      "https://runrace.co.kr/my/settings",
    );
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/workouts/7#/workouts/7")).toBe("https://runrace.co.kr/workouts/_");
  });

  it("referrer도 같은 규칙으로 정제한다", () => {
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/workouts/42/share?return=%2Fx#a")).toBe(
      "https://runrace.co.kr/workouts/_/share",
    );
    expect(sanitizeAnalyticsUrl("https://search.example.com/path?q=runrace")).toBe("https://search.example.com/path");
    expect(sanitizeAnalyticsUrl("")).toBe("");
  });

  it("다른 주소의 경로는 그대로 두고, 해석할 수 없으면 빈 값", () => {
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/challenges/5")).toBe("https://runrace.co.kr/challenges/5");
    expect(sanitizeAnalyticsUrl("https://runrace.co.kr/workout/indoor")).toBe("https://runrace.co.kr/workout/indoor");
    expect(sanitizeAnalyticsUrl("not a url")).toBe("");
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
