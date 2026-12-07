"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Capacitor } from "@capacitor/core";
import { Card } from "@/app/_components/ui/Card";
import { playStoreUrl } from "@/lib/appLinks";
import { isCrewAvailable } from "@/lib/crewAccess";
import { useLocale } from "@/lib/i18n";
import { useSeoHref } from "@/lib/useSeoHref";

/**
 * 비로그인 홈의 "RunRace는 어떤 앱인가요?" 소개.
 *
 * 왜: 홈 정적 HTML이 로그인 유도 문구뿐이라, JS를 실행하지 않는 검색·AI 크롤러가 이 사이트가
 * 무엇인지 설명하는 문장을 찾을 수 없었다. 실제 h2·h3·p 텍스트로 프리렌더 HTML에 굽는다.
 * 문구는 기능이 실제로 하는 일만 적는다(guide_app_* 사용법과 같은 사실).
 * 크루는 한국어 사용자에게만 열려 있어(crewAccess) 다른 언어에서는 소개하지 않는다.
 *
 * 앱(이미 설치한 사람·로그아웃한 기존 사용자)에서는 기능 소개가 잡음이고 SEO 효과도 없어 숨긴다.
 * 웹에서는 접힌 상태(<details>)로 둔다 — 텍스트는 HTML에 그대로 있어 크롤러는 읽고, 화면은 길어지지 않는다.
 */
export function HomeIntroSection() {
  const { t, locale } = useLocale();
  const seoHref = useSeoHref();
  // 프리렌더(웹 기준)와 첫 렌더를 맞추려고 마운트 후 판정한다. 페이지 맨 아래라 앱에서 한 프레임 보였다가
  // 사라져도 화면에 드러나지 않는다.
  const [nativeApp, setNativeApp] = useState(false);
  useEffect(() => {
    setNativeApp(Capacitor.isNativePlatform());
  }, []);

  const features = t.home_intro_features.filter(
    (f) => f.key !== "crew" || isCrewAvailable(locale),
  );

  if (nativeApp) return null;

  return (
    <details className="group mt-9 rounded-card border border-line bg-panel">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <h2 className="text-sm font-bold tracking-[-0.02em] text-ink">{t.home_intro_title}</h2>
        <span className="text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span>
      </summary>
      <div className="px-4 pb-4">
        <p className="text-sm leading-relaxed text-muted">{t.home_intro_lead}</p>

        <div className="mt-4 grid gap-3">
          {features.map((f) => (
            <Card key={f.key} padding="p-4">
              <h3 className="text-sm font-bold text-ink">{f.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">{f.body}</p>
            </Card>
          ))}
        </div>

        <Card padding="p-4" className="mt-3">
          <h3 className="text-sm font-bold text-ink">{t.home_intro_free_title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted">{t.home_intro_free_body}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={playStoreUrl("home_intro")}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center justify-center rounded-control bg-night px-4 text-xs font-bold text-white hover:bg-night/90"
            >
              {t.home_intro_play_cta}
            </a>
            <Link
              href={seoHref("/guides/ios")}
              className="inline-flex min-h-10 items-center justify-center rounded-control border border-line px-4 text-xs font-semibold text-ink hover:bg-panel-muted"
            >
              {t.home_intro_ios_cta}
            </Link>
          </div>
        </Card>
      </div>
    </details>
  );
}
