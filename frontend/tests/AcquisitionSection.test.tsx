// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import type { AdminAcquisition } from "@/lib/api";
import { getAdminAcquisition } from "@/lib/api";
import { AcquisitionSection } from "@/app/sb/_components/AcquisitionSection";

vi.mock("@/lib/api", () => ({ getAdminAcquisition: vi.fn() }));

const user = { uid: "admin" } as User;

/** 백엔드 SignupSourceServiceTest의 병합 결과와 같은 모양. */
const seeded: AdminAcquisition = {
  referenceTime: "2026-12-04T03:00Z",
  totalSignups: 9,
  rows: [
    { kind: "source", source: "blind", medium: "community", signups: 4, firstWorkout7d: 2, eligible: 2, firstWorkout7dEligible: 1 },
    { kind: "referral", source: "m.search.naver.com", medium: null, signups: 3, firstWorkout7d: 1, eligible: 3, firstWorkout7dEligible: 1 },
    { kind: "direct", source: null, medium: null, signups: 1, firstWorkout7d: 0, eligible: 0, firstWorkout7dEligible: 0 },
    { kind: "unreported", source: null, medium: null, signups: 1, firstWorkout7d: 1, eligible: 1, firstWorkout7dEligible: 1 },
  ],
};

function cells(label: string): (string | null)[] {
  const row = within(screen.getByRole("table")).getByText(label).closest("tr") as HTMLElement;
  return within(row).getAllByRole("cell").map((c) => c.textContent);
}

beforeEach(() => {
  vi.mocked(getAdminAcquisition).mockReset();
});
afterEach(cleanup);

describe("/sb 가입 경로 표", () => {
  it("경로별 가입 수·7일 안 첫 운동 수·판정 끝난 가입자 기준 비율을 보여 준다", async () => {
    vi.mocked(getAdminAcquisition).mockResolvedValue(seeded);

    render(<AcquisitionSection user={user} />);

    await screen.findByText("blind");
    expect(screen.getByText("9명")).toBeTruthy();
    expect(cells("blind")).toEqual(["blind", "community", "4명", "2명", "50% (1/2)"]);
    expect(cells("m.search.naver.com (링크 유입)")).toEqual([
      "m.search.naver.com (링크 유입)",
      "referral",
      "3명",
      "1명",
      "33% (1/3)",
    ]);
    // 7일 지난 가입자가 없으면 0%가 아니라 —
    expect(cells("직접 유입")).toEqual(["직접 유입", "-", "1명", "0명", "—"]);
    expect(cells("기록 없음")).toEqual(["기록 없음", "-", "1명", "1명", "100% (1/1)"]);
    // 정의를 화면에 적는다
    expect(screen.getByText(/7×24시간 안에 시작한 운동 기록/)).toBeTruthy();
  });

  it("수집 이후 가입자가 없으면 빈 상태 문구를 보여 준다", async () => {
    vi.mocked(getAdminAcquisition).mockResolvedValue({ referenceTime: "2026-12-04T03:00Z", totalSignups: 0, rows: [] });

    render(<AcquisitionSection user={user} />);

    expect(await screen.findByText("아직 수집 이후 가입자가 없습니다.")).toBeTruthy();
    expect(screen.getByText("0명")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("불러오지 못하면 오류 문구만 보여 준다", async () => {
    vi.mocked(getAdminAcquisition).mockRejectedValue(new Error("boom"));

    render(<AcquisitionSection user={user} />);

    expect(await screen.findByText("가입 경로를 불러오지 못했습니다.")).toBeTruthy();
  });
});
