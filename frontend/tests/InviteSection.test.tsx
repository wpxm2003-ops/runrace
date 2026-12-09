// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import { getAdminInvites } from "@/lib/api";
import { InviteSection } from "@/app/sb/_components/InviteSection";

vi.mock("@/lib/api", () => ({ getAdminInvites: vi.fn() }));

const user = { uid: "admin" } as User;

function statValue(label: string): string | null {
  return screen.getByText(label).nextElementSibling?.textContent ?? null;
}

beforeEach(() => {
  vi.mocked(getAdminInvites).mockReset();
});
afterEach(cleanup);

describe("/sb 대결 초대 카드", () => {
  it("초대 가입·초대자·1명당·레이스 참가 비율을 보여 준다", async () => {
    vi.mocked(getAdminInvites).mockResolvedValue({ invited: 3, inviters: 2, joinedInvitedRace: 2 });

    render(<InviteSection user={user} />);

    await screen.findByText("초대로 가입");
    expect(statValue("초대로 가입")).toBe("3명");
    expect(statValue("데려온 초대자")).toBe("2명");
    expect(statValue("초대자 1명당")).toBe("1.5명");
    expect(statValue("그 레이스 참가")).toBe("67% (2/3)");
  });

  it("받는 중에는 집계 중 문구를 보여 준다", () => {
    vi.mocked(getAdminInvites).mockReturnValue(new Promise(() => {}));

    render(<InviteSection user={user} />);

    expect(screen.getByText("대결 초대를 집계하는 중...")).toBeTruthy();
    expect(screen.queryByText("초대로 가입")).toBeNull();
  });

  it("불러오지 못하면 오류 문구만 보여 준다", async () => {
    vi.mocked(getAdminInvites).mockRejectedValue(new Error("boom"));

    render(<InviteSection user={user} />);

    expect(await screen.findByText("대결 초대를 불러오지 못했습니다.")).toBeTruthy();
    expect(screen.queryByText("초대로 가입")).toBeNull();
  });
});
