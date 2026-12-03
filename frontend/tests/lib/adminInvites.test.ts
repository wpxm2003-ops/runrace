import { describe, expect, it } from "vitest";
import { invitedJoinRateLabel, invitesPerInviterLabel } from "@/lib/adminInvites";

describe("/sb 대결 초대 카드", () => {
  it("초대자 1명당 가입자 수와 그 레이스 참가 비율을 낸다", () => {
    const totals = { invited: 3, inviters: 2, joinedInvitedRace: 2 };
    expect(invitesPerInviterLabel(totals)).toBe("1.5명");
    expect(invitedJoinRateLabel(totals)).toBe("67% (2/3)");
  });

  it("아직 아무도 없으면 0이 아니라 빈 값으로 둔다", () => {
    const empty = { invited: 0, inviters: 0, joinedInvitedRace: 0 };
    expect(invitesPerInviterLabel(empty)).toBeNull();
    expect(invitedJoinRateLabel(empty)).toBeNull();
  });
});
