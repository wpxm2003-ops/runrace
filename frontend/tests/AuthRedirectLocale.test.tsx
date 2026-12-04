// @vitest-environment jsdom

import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AuthRedirectHandler } from "@/app/_components/AuthRedirectHandler";
import { loginReturnPath, prepareOAuthRedirect } from "@/lib/authLogin";
import { nativeNavigate } from "@/lib/nativeNav";

vi.mock("firebase/auth", () => ({
  getRedirectResult: vi.fn().mockResolvedValue({ user: { uid: "test-runner", metadata: {} } }),
}));
vi.mock("@/lib/firebase", () => ({ auth: {} }));
vi.mock("@/lib/api", () => ({ syncBackendLogin: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/AuthProvider", () => ({ markLoggedIn: vi.fn() }));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), setAnalyticsUser: vi.fn() }));

it("returns an OAuth sign-in to the invited race with the language selected on login", async () => {
  const invite = "/challenges/12?lang=ja&inv=3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b&utm_source=invite#join";
  prepareOAuthRedirect(loginReturnPath(invite, "en"));
  const { unmount } = render(<AuthRedirectHandler />);

  await waitFor(() => expect(nativeNavigate).toHaveBeenCalledWith(invite.replace("lang=ja", "lang=en")));
  unmount();
});
