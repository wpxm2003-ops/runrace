import { describe, expect, it } from "vitest";
import { isPopupClosedByUser } from "@/lib/authLogin";

describe("isPopupClosedByUser", () => {
  it("treats a web popup close and a native sign-in cancel as a quiet close", () => {
    expect(isPopupClosedByUser({ code: "auth/popup-closed-by-user" })).toBe(true);
    expect(isPopupClosedByUser(new Error("The user canceled the sign-in flow."))).toBe(true);
    expect(isPopupClosedByUser(new Error("Sign in cancelled"))).toBe(true);
    // Android 예전 GoogleSignIn 경로의 취소(ApiException 12501 = SIGN_IN_CANCELLED)
    expect(isPopupClosedByUser(new Error("12501: "))).toBe(true);
  });

  it("does not hide real failures", () => {
    expect(isPopupClosedByUser(new Error("auth/network-request-failed"))).toBe(false);
    expect(isPopupClosedByUser(new Error("No credentials available"))).toBe(false);
    expect(isPopupClosedByUser(new Error("112501: x"))).toBe(false);
  });
});
