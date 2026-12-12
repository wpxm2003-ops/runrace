// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ko } from "@/lib/i18n/locales/ko";

const { createCrewMatch } = vi.hoisted(() => ({ createCrewMatch: vi.fn() }));
const user = { uid: "runner" };

vi.mock("@/lib/i18n", () => ({ useLocale: () => ({ t: ko, locale: "ko" }) }));
vi.mock("@/lib/useRequireAuth", () => ({ useRequireAuth: () => ({ user, loading: false }) }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn() }));
vi.mock("@/lib/auth", () => ({ handleAuthFailure: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/app/_components/PageLayout", () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/app/challenges/_components/DateTimePickerSheet", () => ({
  DateTimePickerSheet: ({
    label, value, onChange,
  }: { label: string; value: string; onChange: (value: string) => void }) => (
    <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("@/lib/api", () => ({
  createCrewMatch,
  invalidateCrewMatches: vi.fn(),
  useMyCrewMatches: () => ({ data: null }),
  useMyCrew: () => ({
    data: { crew: { isLeader: true, members: [
      { userId: "a", nickname: "Anna" },
      { userId: "b", nickname: "Ben" },
    ] } },
  }),
  useCrewSearch: () => ({ data: [{ id: 9, name: "Opposing Club", memberCount: 2 }] }),
}));

import CrewChallengePage from "@/app/crew/challenge/page";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T12:04:59"));
  createCrewMatch.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function openFilledForm(end: string) {
  render(<CrewChallengePage />);
  fireEvent.change(screen.getByLabelText(ko.crew_match_opponent_label), { target: { value: "Opposing" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  fireEvent.click(screen.getByRole("button", { name: /Opposing Club/ }));
  fireEvent.click(screen.getByRole("button", { name: /Anna/ }));
  fireEvent.click(screen.getByRole("button", { name: /Ben/ }));
  fireEvent.change(screen.getByLabelText(ko.create_field_start), { target: { value: "2026-12-12T12:02" } });
  fireEvent.change(screen.getByLabelText(ko.create_field_end), { target: { value: end } });
}

describe("crew challenge date submission", () => {
  it("sends the checked, adjusted start date", async () => {
    await openFilledForm("2026-12-12T13:00");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: ko.crew_match_send_btn })));
    expect(createCrewMatch).toHaveBeenCalledExactlyOnceWith({
      opponentCrewName: "Opposing Club",
      rosterSize: 2,
      startAt: new Date("2026-12-12T12:05").toISOString(),
      endAt: new Date("2026-12-12T13:00").toISOString(),
      rosterUserIds: ["a", "b"],
    }, user);
  });

  it("rejects an end at the adjusted start before calling the API", async () => {
    await openFilledForm("2026-12-12T12:05");
    fireEvent.click(screen.getByRole("button", { name: ko.crew_match_send_btn }));
    expect(screen.getByText(ko.create_err_end_after_start)).toBeTruthy();
    expect(createCrewMatch).not.toHaveBeenCalled();
  });
});
