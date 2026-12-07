"use client";

import { useCallback } from "react";
import { usePathname } from "next/navigation";
import type { Locale } from "@/lib/i18n/translations";
import { PREFIXED_LOCALES, seoHref } from "@/lib/seo";

/**
 * 지금 페이지가 언어 접두사 경로(/en/…)면 공개 페이지 링크를 같은 언어의 사본으로 바꿔 주는 함수.
 * 접두사 없는 경로(앱 안 화면·한국어 페이지)에서는 링크를 그대로 둔다 — 앱 사용자의 화면 언어는
 * 경로가 아니라 언어 설정이 정하고, 앱 화면 경로를 바꾸면 탭 선택 등 경로 비교가 어긋난다.
 * 크롤러가 /en/guides에서 한국어 /guides/app으로 빠지지 않게 하는 것이 목적이다.
 */
export function useSeoHref(): (path: string) => string {
  const pathname = usePathname() ?? "/";
  const first = pathname.split("/")[1]?.replace(/\.html$/, "");
  const locale = (PREFIXED_LOCALES as string[]).includes(first ?? "") ? (first as Locale) : "ko";
  return useCallback((path: string) => seoHref(path, locale), [locale]);
}
