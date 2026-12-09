import { describe, expect, it } from "vitest";
import { unitSyncAction } from "@/lib/unitSync";

describe("unitSyncAction", () => {
  it("기기 값을 읽기 전에는 아무것도 하지 않는다", () => {
    expect(unitSyncAction(null, "km", "mi")).toEqual({});
  });

  it("직접 고른 단위는 계정과 다르면 계정에 쓴다", () => {
    expect(unitSyncAction("stored", "mi", "km")).toEqual({ push: "mi" });
    expect(unitSyncAction("stored", "mi", null)).toEqual({ push: "mi" });
    expect(unitSyncAction("stored", "km", "km")).toEqual({});
  });

  it("추측한 단위는 계정 값이 있으면 계정 값을 따른다", () => {
    expect(unitSyncAction("guessed", "km", "mi")).toEqual({ adopt: "mi" });
    expect(unitSyncAction("guessed", "mi", "mi")).toEqual({});
  });

  it("계정 값이 없으면(예전 계정) 지금 단위를 계정에 쓴다", () => {
    expect(unitSyncAction("guessed", "mi", null)).toEqual({ push: "mi" });
    expect(unitSyncAction("guessed", "km", undefined)).toEqual({ push: "km" });
  });

  it("계정 값을 따른 뒤 계정이 바뀌면 다시 따른다", () => {
    expect(unitSyncAction("account", "mi", "km")).toEqual({ adopt: "km" });
    expect(unitSyncAction("account", "mi", "mi")).toEqual({});
  });
});
