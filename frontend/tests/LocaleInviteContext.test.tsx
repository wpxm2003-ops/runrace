// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/lib/nativeNav", () => ({ nativeNavigate: vi.fn() }));

import { LocaleProvider, useLocale } from "@/lib/i18n/LocaleContext";
import { localeEntryConfig } from "@/lib/i18n/localeEntry";

function Probe({ log }: { log: string[] }) {
  const { locale } = useLocale();
  log.push(locale);
  return null;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it("언어를 직접 고른 사용자는 초대 링크 언어로 그 화면만 보고, 탭 문맥에는 남기지 않는다", () => {
  localStorage.setItem(localeEntryConfig.preferenceKey, "ko");
  window.history.replaceState(null, "", "/challenges/12?lang=en");
  const log: string[] = [];
  render(<LocaleProvider><Probe log={log} /></LocaleProvider>);

  expect(log.at(-1)).toBe("en");
  expect(sessionStorage.getItem(localeEntryConfig.contextKey)).toBeNull();
});

it("언어를 고른 적이 없으면 초대 링크 언어를 탭 문맥으로 이어 간다", () => {
  window.history.replaceState(null, "", "/challenges/12?lang=en");
  const log: string[] = [];
  render(<LocaleProvider><Probe log={log} /></LocaleProvider>);

  expect(log.at(-1)).toBe("en");
  expect(sessionStorage.getItem(localeEntryConfig.contextKey)).toBe("en");
});
