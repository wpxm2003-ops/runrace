// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { en } from "@/lib/i18n/locales/en";

const mocks = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/i18n", () => ({
  LOCALES: [{ code: "en", label: "English" }],
  useLocale: () => ({ t: en, locale: "en", setLocale: vi.fn() }),
}));
vi.mock("@/lib/useAuthUser", () => ({ useAuthUser: () => ({ user: null, loading: false, hint: false }) }));
vi.mock("@/lib/auth", () => ({ logout: vi.fn() }));
vi.mock("@/lib/WorkoutSessionProvider", () => ({ useWorkoutSessionContext: () => ({ status: "idle" }) }));
vi.mock("@/app/_components/NavProgressProvider", () => ({ useNavProgress: () => ({ pendingHref: null }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { BottomNavigation } from "@/app/_components/BottomNav";
import { AppHeader } from "@/app/_components/SiteHeader";

afterEach(() => cleanup());

function homeLinks(): string[] {
  const logo = screen.getByRole("link", { name: en.header_home_aria });
  const tab = screen.getByRole("link", { name: en.nav_home });
  return [logo.getAttribute("href")!, tab.getAttribute("href")!];
}

describe("헤더 로고·홈 탭 링크", () => {
  it("언어별 공개 페이지에서는 같은 언어의 홈으로 간다", () => {
    mocks.pathname = "/ja/tools/pace-calculator";
    render(
      <>
        <AppHeader />
        <BottomNavigation />
      </>,
    );
    expect(homeLinks()).toEqual(["/ja", "/ja"]);
  });

  it("언어별 홈에서도 같은 언어의 홈을 가리키고 홈 탭이 선택된다", () => {
    mocks.pathname = "/en";
    render(<BottomNavigation />);
    const tab = screen.getByRole("link", { name: en.nav_home });
    expect(tab.getAttribute("href")).toBe("/en");
    expect(tab.getAttribute("aria-current")).toBe("page");
  });

  it("한국어·앱 화면에서는 그대로 /", () => {
    for (const path of ["/guides", "/records"]) {
      mocks.pathname = path;
      render(
        <>
          <AppHeader />
          <BottomNavigation />
        </>,
      );
      expect(homeLinks()).toEqual(["/", "/"]);
      cleanup();
    }
  });
});
