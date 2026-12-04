// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PacerPicker } from "@/app/challenges/_components/PacerPicker";

vi.mock("@/lib/i18n", async () => {
  const { ko } = await import("@/lib/i18n/locales/ko");
  return { useLocale: () => ({ t: ko, locale: "ko" }) };
});
vi.mock("@/lib/UnitContext", () => ({ useUnit: () => ({ unit: "km", setUnit: vi.fn() }) }));

afterEach(cleanup);

const WEEK = { startAt: "2026-12-05T00:00", endAt: "2026-12-12T00:00", goalKm: 30 };

describe("PacerPicker", () => {
  it("explains the virtual rival and shows intensity + daily distance per pace", () => {
    render(<PacerPicker value={450} onChange={vi.fn()} />);
    expect(screen.getByText("가상 상대(페이서)")).toBeTruthy();
    expect(screen.getByText(/^친구가 없어도 혼자 대결할 수 있는 가상 러너예요\./)).toBeTruthy();
    expect(screen.getByText(`느긋하게 7'30"/km`)).toBeTruthy();
    expect(screen.getByText("하루 4km")).toBeTruthy();
    expect(screen.getByText(`보통 6'30"/km`)).toBeTruthy();
    expect(screen.getByText("하루 4.6km")).toBeTruthy();
    expect(screen.getByText(`빠르게 5'30"/km`)).toBeTruthy();
    expect(screen.getByText("하루 5.5km")).toBeTruthy();
    expect(screen.getByText("없음")).toBeTruthy();
    // 기간·목표를 모르면 미리보기는 없다.
    expect(screen.queryByTestId("pacer-forecast")).toBeNull();
  });

  it("previews where the pacer ends up when it can't finish", () => {
    render(<PacerPicker value={450} onChange={vi.fn()} race={WEEK} />);
    expect(screen.getByTestId("pacer-forecast").textContent).toBe(
      "이 레이스에서 페이서는 끝날 때 약 28km까지 가요. 30km를 먼저 채우면 이겨요.",
    );
  });

  it("previews the day the pacer finishes", () => {
    render(<PacerPicker value={390} onChange={vi.fn()} race={WEEK} />);
    expect(screen.getByTestId("pacer-forecast").textContent).toBe(
      "페이서는 7일째에 30km를 완주해요. 그보다 먼저 채우면 이겨요.",
    );
  });

  it("hides the preview with no pacer or an empty period/goal", () => {
    const { rerender } = render(<PacerPicker value={0} onChange={vi.fn()} race={WEEK} />);
    expect(screen.queryByTestId("pacer-forecast")).toBeNull();
    rerender(<PacerPicker value={450} onChange={vi.fn()} race={{ ...WEEK, endAt: "" }} />);
    expect(screen.queryByTestId("pacer-forecast")).toBeNull();
    rerender(<PacerPicker value={450} onChange={vi.fn()} race={{ ...WEEK, goalKm: Number.NaN }} />);
    expect(screen.queryByTestId("pacer-forecast")).toBeNull();
  });
});
