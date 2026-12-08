// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChallengeMember, PacerInfo } from "@/lib/api/types";
import { ChallengeLeaderboard } from "@/app/challenges/_components/ChallengeLeaderboard";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/i18n", async () => {
  const { ko } = await import("@/lib/i18n/locales/ko");
  return { useLocale: () => ({ t: ko, locale: "ko" }) };
});
vi.mock("@/lib/UnitContext", () => ({ useUnit: () => ({ unit: "km", setUnit: vi.fn() }) }));

afterEach(cleanup);

function member(userId: string, totalKm: number, finalRank: number | null = null): ChallengeMember {
  return {
    userId,
    nickname: userId,
    totalKm: String(totalKm),
    progressPercent: totalKm * 10,
    finished: false,
    finishedAt: null,
    finalRank,
    isRival: false,
    liveActive: false,
  };
}

const PACER: PacerInfo = {
  paceSecPerKm: 450,
  dailyRunMinutes: 30,
  totalKm: "4.000",
  progressPercent: "40.0",
  finished: false,
  finishedAt: null,
};

describe("ChallengeLeaderboard with a pacer bot", () => {
  it("shows the pacer as a labeled bot row between people without shifting their ranks", () => {
    render(
      <ChallengeLeaderboard
        members={[member("me", 6), member("other", 3)]}
        goalKm={10}
        hasStarted
        hasEnded={false}
        myUserId="me"
        pacer={PACER}
        onNudge={vi.fn()}
      />,
    );
    const row = screen.getByTestId("pacer-row");
    expect(within(row).getByText(`페이서 7'30"/km`)).toBeTruthy();
    expect(within(row).getByText("봇")).toBeTruthy();
    // 진행 거리와 하루 거리로 "어떤 상대인지" 보여 준다.
    expect(within(row).getByText("오늘까지 4.0km · 하루 4km씩 · 순위 밖")).toBeTruthy();
    // 봇에는 콕 찌르기 버튼이 없다(푸시 대상이 아니다).
    expect(within(row).queryByText(/콕/)).toBeNull();
    // 사람 순위는 1, 2 그대로 — 페이서가 2위를 차지하지 않는다.
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.queryByText("3")).toBeNull();
  });

  it("tells a finished runner whether they beat the pacer", () => {
    render(
      <ChallengeLeaderboard
        members={[member("me", 5, 1), member("other", 1, 2)]}
        goalKm={10}
        hasStarted
        hasEnded
        myUserId="me"
        pacer={{ ...PACER, totalKm: "8.000", progressPercent: "80.0" }}
      />,
    );
    expect(screen.getByText(`🤖 페이서(7'30"/km)까지 3.00 km! 다음 레이스에서 따라잡아요.`))
      .toBeTruthy();
    expect(screen.getByText("최종 8.0km · 하루 4km씩 · 순위 밖")).toBeTruthy();
  });

  it("does not call a solo runner the winner when the pacer beat them", () => {
    render(
      <ChallengeLeaderboard
        members={[member("me", 5, 1)]}
        goalKm={10}
        hasStarted
        hasEnded
        myUserId="me"
        pacer={{ ...PACER, totalKm: "8.000", progressPercent: "80.0" }}
      />,
    );
    expect(screen.queryByText(/우승입니다/)).toBeNull();
    expect(screen.getByText(`🤖 페이서(7'30"/km)까지 3.00 km! 다음 레이스에서 따라잡아요.`))
      .toBeTruthy();
  });

  it("renders no pacer row when the race has none", () => {
    render(
      <ChallengeLeaderboard
        members={[member("me", 5)]}
        goalKm={10}
        hasStarted
        hasEnded={false}
        myUserId="me"
      />,
    );
    expect(screen.queryByTestId("pacer-row")).toBeNull();
  });
});
