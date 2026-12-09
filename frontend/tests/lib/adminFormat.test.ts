import { describe, expect, it } from "vitest";
import { ratioLabel } from "@/lib/adminFormat";

describe("ratioLabel", () => {
  it("반올림한 퍼센트와 분자·분모를 함께 보여 준다", () => {
    expect(ratioLabel(1, 3)).toBe("33% (1/3)");
    expect(ratioLabel(2, 3)).toBe("67% (2/3)");
  });

  it("분모가 없으면 0%가 아니라 null", () => {
    expect(ratioLabel(0, 0)).toBeNull();
  });
});
