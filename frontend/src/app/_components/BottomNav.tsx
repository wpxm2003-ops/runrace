"use client";

import { useNavProgress } from "@/app/_components/NavProgressProvider";
import { useAuthUser } from "@/lib/useAuthUser";
import { useLocale } from "@/lib/i18n";
import { useSeoHref } from "@/lib/useSeoHref";
import { usePathname } from "next/navigation";
import { useMemo, type ReactNode } from "react";

type NavItem = {
  id: string;
  label: string;
  href: string;
  icon: ReactNode;
  isActive: (pathname: string) => boolean;
};

function NavIcon({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-6 w-6 items-center justify-center [&>svg]:h-6 [&>svg]:w-6">
      {children}
    </span>
  );
}

const ICONS = {
  home: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5Z" />
    </svg>
  ),
  challenge: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M5 4v16" strokeLinecap="round" />
      <rect x="6" y="5" width="12" height="9" rx="0.5" />
      <rect x="6" y="5" width="3" height="3" fill="currentColor" stroke="none" />
      <rect x="12" y="5" width="3" height="3" fill="currentColor" stroke="none" />
      <rect x="9" y="8" width="3" height="3" fill="currentColor" stroke="none" />
      <rect x="15" y="8" width="3" height="3" fill="currentColor" stroke="none" />
      <rect x="6" y="11" width="3" height="3" fill="currentColor" stroke="none" />
      <rect x="12" y="11" width="3" height="3" fill="currentColor" stroke="none" />
    </svg>
  ),
  records: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3v4M16 3v4M4 10h16" />
    </svg>
  ),
  fitness: (
    <span
      style={{
        display: "block",
        width: 24,
        height: 24,
        backgroundColor: "currentColor",
        WebkitMaskImage: "url(/icons/runner.png)",
        WebkitMaskSize: "contain",
        WebkitMaskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskImage: "url(/icons/runner.png)",
        maskSize: "contain",
        maskRepeat: "no-repeat",
        maskPosition: "center",
      }}
      aria-hidden="true"
    />
  ),
  my: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7" />
    </svg>
  ),
};

export function BottomNavigation() {
  const pathname = usePathname() ?? "/";
  const { pendingHref } = useNavProgress();
  const { user, loading } = useAuthUser();
  const { t } = useLocale();
  // 인증 복원 중에는 /my 로 보내 useRequireAuth 가 로딩을 기다리게 한다 (조기 /login 방지)
  const myHref = user || loading ? "/my" : "/login";
  const activePath = pendingHref?.split("?")[0].split("#")[0] ?? pathname;
  // 언어별 공개 페이지(/en/guides 등)에서 홈 탭은 같은 언어의 홈으로. 나머지 탭은 앱 화면이라 그대로.
  const seoHref = useSeoHref();
  const homeHref = seoHref("/");

  const items: NavItem[] = useMemo(
    () => [
      {
        id: "home",
        label: t.nav_home,
        href: homeHref,
        icon: ICONS.home,
        isActive: (p) => p === "/" || ["/en", "/es", "/ja", "/zh"].includes(p),
      },
      {
        id: "challenges",
        label: t.nav_races,
        href: "/challenges",
        icon: ICONS.challenge,
        isActive: (p) => p === "/challenges" || p.startsWith("/challenges/"),
      },
      {
        id: "workout",
        label: t.nav_workout,
        href: "/workout",
        icon: ICONS.fitness,
        isActive: (p) => p === "/workout" || p.startsWith("/workout/"),
      },
      {
        id: "records",
        label: t.nav_records,
        href: "/records",
        icon: ICONS.records,
        isActive: (p) => p === "/records" || p.startsWith("/records/"),
      },
      {
        id: "my",
        label: t.nav_profile,
        href: myHref,
        icon: ICONS.my,
        isActive: (p) => p === "/login" || p === "/my" || p.startsWith("/my/") || p === "/rivals" || p === "/shoes",
      },
    ],
    [t, myHref, homeHref],
  );

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-30 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
      aria-label={t.nav_main_menu}
    >
      <div className="mx-auto flex h-16 max-w-2xl items-stretch justify-around px-2">
        {items.map((item) => {
          const active = item.isActive(activePath);
          return (
            <a
              key={item.id}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[10px] transition-colors ${
                active ? "font-bold text-brand" : "font-medium text-muted hover:text-ink"
              }`}
            >
              <NavIcon>{item.icon}</NavIcon>
              <span className="max-w-full truncate whitespace-nowrap">{item.label}</span>
              {active ? (
                <span className="mt-0.5 h-0.5 w-5 rounded-full bg-brand" />
              ) : (
                <span className="mt-0.5 h-0.5 w-5" />
              )}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
