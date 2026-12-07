import { describe, expect, it } from "vitest";
import { sanitizeAnalyticsUrl, sanitizeReferrer } from "@/lib/analytics";
import { pushTypeForAnalytics } from "@/lib/pushAnalytics";

const S = sanitizeAnalyticsUrl;

describe("sanitizeAnalyticsUrl (GA4 page_location·page_referrer)", () => {
  it("운동 상세·공유 경로는 고정 템플릿으로 바꾼다", () => {
    expect(S("https://runrace.co.kr/workouts/123")).toBe("https://runrace.co.kr/workouts/_");
    expect(S("https://runrace.co.kr/workouts/123/share")).toBe("https://runrace.co.kr/workouts/_/share");
    expect(S("http://localhost/en/workouts/9/share")).toBe("http://localhost/workouts/_/share");
    expect(S("https://runrace.co.kr/workouts/view")).toBe("https://runrace.co.kr/workouts/_");
  });

  it("앱 .html 폴백 경로도 같은 템플릿으로 바꾼다", () => {
    expect(S("https://localhost/workouts/123.html")).toBe("https://localhost/workouts/_");
    expect(S("https://localhost/workouts/123/share.html")).toBe("https://localhost/workouts/_/share");
  });

  describe("인코딩 경계", () => {
    it("인코딩된 슬래시·글자로 쓴 운동 경로도 풀어서 템플릿으로 바꾼다", () => {
      expect(S("https://runrace.co.kr/workouts%2F123")).toBe("https://runrace.co.kr/workouts/_");
      expect(S("https://runrace.co.kr/%77orkouts/123/share")).toBe("https://runrace.co.kr/workouts/_/share");
      expect(S("https://runrace.co.kr/WORKOUTS/123")).toBe("https://runrace.co.kr/workouts/_");
    });

    it("2겹 인코딩까지 풀어서 판정한다", () => {
      expect(S("https://runrace.co.kr/workouts%252F123")).toBe("https://runrace.co.kr/workouts/_");
      expect(S("https://runrace.co.kr/%2577orkouts%252F123%252Fshare")).toBe(
        "https://runrace.co.kr/workouts/_/share",
      );
    });

    it("인코딩된 역슬래시·탭도 브라우저처럼 풀어서 판정한다", () => {
      expect(S("https://runrace.co.kr/workouts%5C987654")).toBe("https://runrace.co.kr/workouts/_");
      expect(S("https://runrace.co.kr/workouts%255C987654/share")).toBe("https://runrace.co.kr/workouts/_/share");
      expect(S("https://runrace.co.kr/work%09outs/987654")).toBe("https://runrace.co.kr/workouts/_");
    });

    it("3겹 이상이거나 잘못된 인코딩이면 경로 전체를 버린다", () => {
      expect(S("https://runrace.co.kr/workouts%25252F123")).toBe("https://runrace.co.kr/");
      expect(S("https://runrace.co.kr/workouts/%E0%A4%A")).toBe("https://runrace.co.kr/");
    });

    it("다른 경로의 한글·공백 인코딩은 그대로 둔다", () => {
      expect(S("https://runrace.co.kr/guides/%ED%8E%98%EC%9D%B4%EC%8A%A4")).toBe(
        "https://runrace.co.kr/guides/%ED%8E%98%EC%9D%B4%EC%8A%A4",
      );
    });

    it("UTM 값에 인코딩된 경로가 있으면 버린다(1겹·2겹 모두)", () => {
      expect(S("https://runrace.co.kr/?utm_campaign=%2Fworkouts%2F123&utm_source=geeknews")).toBe(
        "https://runrace.co.kr/?utm_source=geeknews",
      );
      expect(S("https://runrace.co.kr/?utm_campaign=%252Fworkouts%252F123")).toBe("https://runrace.co.kr/");
      expect(S("https://runrace.co.kr/?utm_medium=a%20b")).toBe("https://runrace.co.kr/");
    });
  });

  it("로그인 복귀 경로 등 내부 경로를 담은 쿼리를 지운다", () => {
    expect(S("https://runrace.co.kr/login?return=%2Fworkouts%2F123")).toBe("https://runrace.co.kr/login");
    expect(S("https://runrace.co.kr/workouts/view?id=123&inv=9")).toBe("https://runrace.co.kr/workouts/_");
  });

  it("UTM은 source·medium·campaign의 고정 캠페인 코드만 남긴다", () => {
    expect(
      S("https://runrace.co.kr/?utm_source=geeknews&return=%2Fx&utm_medium=community&utm_campaign=show_gn&utm_content=a"),
    ).toBe("https://runrace.co.kr/?utm_source=geeknews&utm_medium=community&utm_campaign=show_gn");
    for (const value of ["blind", "dc", "dcinside", "disquiet", "geeknews", "invite", "runrace_web"]) {
      expect(S(`https://runrace.co.kr/?utm_source=${value}`)).toBe(`https://runrace.co.kr/?utm_source=${value}`);
    }
    for (const value of ["community", "home_intro", "app_banner"]) {
      expect(S(`https://runrace.co.kr/?utm_medium=${value}`)).toBe(`https://runrace.co.kr/?utm_medium=${value}`);
    }
    for (const value of ["launch", "show_gn"]) {
      expect(S(`https://runrace.co.kr/?utm_campaign=${value}`)).toBe(`https://runrace.co.kr/?utm_campaign=${value}`);
    }
  });

  it("허용하지 않은 쿼리 이름(상속 속성 이름 포함)은 그 이름만 버리고 주소와 캠페인은 남긴다", () => {
    expect(S("https://runrace.co.kr/challenges/5?constructor=x&utm_source=geeknews")).toBe(
      "https://runrace.co.kr/challenges/_?utm_source=geeknews",
    );
    expect(S("https://runrace.co.kr/?__proto__=1&toString=2&hasOwnProperty=3&utm_campaign=launch")).toBe(
      "https://runrace.co.kr/?utm_campaign=launch",
    );
    expect(S("https://runrace.co.kr/records?valueOf=1")).toBe("https://runrace.co.kr/records");
  });

  it("목록에 없는 UTM 값·식별자 같은 값은 버린다", () => {
    expect(S("https://runrace.co.kr/?utm_source=kakao")).toBe("https://runrace.co.kr/");
    expect(S("https://runrace.co.kr/?utm_source=Geeknews")).toBe("https://runrace.co.kr/");
    expect(S("https://runrace.co.kr/?utm_campaign=123")).toBe("https://runrace.co.kr/");
    // 초대 링크의 레이스 ID 캠페인 — source는 남고 campaign은 버린다.
    expect(S("https://runrace.co.kr/challenges/5?utm_source=invite&utm_campaign=race:5")).toBe(
      "https://runrace.co.kr/challenges/_?utm_source=invite",
    );
    // 다른 키의 값은 그 키에서만 허용된다.
    expect(S("https://runrace.co.kr/?utm_medium=launch")).toBe("https://runrace.co.kr/");
  });

  it("프래그먼트를 지운다", () => {
    expect(S("https://runrace.co.kr/my/settings#health-connect")).toBe("https://runrace.co.kr/my/settings");
    expect(S("https://runrace.co.kr/workouts/7#/workouts/7")).toBe("https://runrace.co.kr/workouts/_");
  });

  it("referrer도 같은 규칙으로 정제한다", () => {
    expect(S("https://runrace.co.kr/workouts/42/share?return=%2Fx#a")).toBe("https://runrace.co.kr/workouts/_/share");
    expect(S("https://search.example.com/path?q=runrace")).toBe("https://search.example.com/path");
    expect(S("")).toBe("");
  });

  it("다른 화면의 식별자 세그먼트(숫자 포함·UUID·긴 토큰)도 `_`로 바꾼다", () => {
    expect(S("https://runrace.co.kr/challenges/5")).toBe("https://runrace.co.kr/challenges/_");
    expect(S("https://runrace.co.kr/en/challenges/5/edit")).toBe("https://runrace.co.kr/en/challenges/_/edit");
    expect(S("https://localhost/challenges/5/edit.html")).toBe("https://localhost/challenges/_/edit.html");
    expect(S("https://localhost/crew/9.html")).toBe("https://localhost/crew/_");
    expect(S("https://runrace.co.kr/training/report%2F123")).toBe("https://runrace.co.kr/training/report/_");
    expect(S("https://runrace.co.kr/crew%5C9")).toBe("https://runrace.co.kr/crew/_");
    expect(S("https://ex.com/u/abcdefab-cdef-abcd-efab-cdefabcdefab")).toBe("https://ex.com/u/_");
    expect(S("https://ex.com/u/aBcDeFgHiJkLmNoPqRsTuV/x")).toBe("https://ex.com/u/_/x");
  });

  it("ID 없는 다른 경로는 그대로 두고, 해석할 수 없으면 빈 값", () => {
    expect(S("https://runrace.co.kr/crew/view")).toBe("https://runrace.co.kr/crew/view");
    expect(S("https://runrace.co.kr/tools/pace-calculator")).toBe("https://runrace.co.kr/tools/pace-calculator");
    expect(S("https://runrace.co.kr/workouts")).toBe("https://runrace.co.kr/workouts");
    expect(S("https://runrace.co.kr/workout/indoor")).toBe("https://runrace.co.kr/workout/indoor");
    expect(S("not a url")).toBe("");
  });

  it("다른 출처의 첫 referrer는 출처만 남기고, 같은 출처는 같은 규칙으로 정제한다", () => {
    const app = "https://runrace.co.kr";
    expect(sanitizeReferrer("https://ex.com/members/alice?ref=x#y", app)).toBe("https://ex.com/");
    expect(sanitizeReferrer("https://runrace.co.kr/challenges/5?inv=x", app)).toBe("https://runrace.co.kr/challenges/_");
    expect(sanitizeReferrer("", app)).toBe("");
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
