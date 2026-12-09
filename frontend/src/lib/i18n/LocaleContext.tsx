"use client";

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { localText } from "../safeStorage";
import { type Locale, translations } from "./translations";
import { apiErrorTextsFor, setApiErrorTexts } from "@/lib/api/errorTexts";
import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";
import type { LocaleSource } from "./localeSource";
import { localeEntryConfig, localeSelectionHref, resolveEntryLocale } from "./localeEntry";
import { nativeNavigate } from "../nativeNav";

const localeStore = localText(localeEntryConfig.preferenceKey);

type LocaleContextValue = {
  locale: Locale;
  localeSource: LocaleSource;
  t: (typeof translations)["ko"];
  setLocale: (next: Locale) => void;
  /** 화면 언어가 기본값뿐일 때 로그인 계정의 언어를 쓴다(LanguageSync). 이미 정해진 언어는 바꾸지 않는다. */
  adoptAccountLocale: (next: Locale) => void;
};

const LocaleContext = createContext<LocaleContextValue | null>(null);

// Observe query-only navigation (including installed-app invite links) while
// keeping the rest of the shell eligible for static rendering.
function LocaleSearchObserver({ sync }: { sync: () => void }) {
  const search = useSearchParams();
  useIsomorphicLayoutEffect(sync, [search, sync]);
  return null;
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Both the export and the first React render use the URL's static language.
  const staticState = resolveEntryLocale(pathname, localeEntryConfig);
  const [localeState, setLocaleState] = useState(staticState);
  const { locale, source: localeSource } =
    staticState.source === "path" && staticState.locale !== localeState.locale
      ? staticState
      : localeState;

  const sync = useCallback(() => {
    const resolved = resolveEntryLocale(window.location.pathname, localeEntryConfig, window);
    if (resolved.source === "path" || resolved.source === "link") {
      try {
        const preferred = localeStore.get();
        // 초대 링크의 언어(보낸 사람의 화면 언어)는 그 링크 화면에만 쓴다. 언어를 직접 고른 적이 있는
        // 사용자라면 탭 문맥에 남기지 않아, 링크를 벗어나면 고른 언어로 돌아간다.
        const keepsUserChoice =
          resolved.source === "link" && localeEntryConfig.codes.includes(preferred as Locale);
        if (resolved.locale === preferred || keepsUserChoice) {
          sessionStorage.removeItem(localeEntryConfig.contextKey);
        } else {
          sessionStorage.setItem(localeEntryConfig.contextKey, resolved.locale);
        }
      } catch {
        // The explicit URL still works when session storage is disabled.
      }
    }
    setLocaleState((current) => {
      if (current.locale === resolved.locale && (current.source === resolved.source || current.source === "user")) {
        return current;
      }
      return resolved;
    });
  }, []);

  useIsomorphicLayoutEffect(sync, [pathname, sync]);
  useIsomorphicLayoutEffect(() => {
    document.documentElement.lang = locale;
    if (localeSource !== "initial") document.documentElement.removeAttribute("data-locale-pending");
  }, [locale, localeSource]);

  // API 계층(apiError.ts·client.ts)은 React 밖이라 useLocale을 쓸 수 없어 문구가 한국어로
  // 박혀 있었다 — 어떤 언어를 쓰든 서버 오류·네트워크 오류·인증 만료 배너만 한국어로 떴다.
  //
  // 등록은 렌더가 아니라 커밋 이후(페인트 전)에 한다. 렌더 중에 전역을 바꾸면 동시 렌더가
  // 중단·폐기됐을 때 실제 화면 로케일과 전역 문구가 어긋난다. 첫 커밋 전에는 API 호출 자체가
  // 없으므로 기본값이 노출될 창도 없다.
  const t = translations[locale];
  useIsomorphicLayoutEffect(() => {
    setApiErrorTexts(apiErrorTextsFor(t));
  }, [t]);

  const setLocale = useCallback((next: Locale) => {
    localeStore.set(next);
    try {
      sessionStorage.removeItem(localeEntryConfig.contextKey);
    } catch {
      // The setting still applies to the current render.
    }
    setLocaleState({ locale: next, source: "user" });

    const current = new URL(window.location.href);
    const href = localeSelectionHref(current, next);
    if (href === current.pathname + current.search + current.hash) return;
    if (href.split(/[?#]/)[0] !== current.pathname) {
      nativeNavigate(href, { replace: true });
    } else {
      window.history.replaceState(null, "", href);
    }
  }, []);

  const adoptAccountLocale = useCallback((next: Locale) => {
    // 다음 방문에도 로그인 전부터 같은 언어가 보이게 저장한다(이후 출처는 "stored").
    localeStore.set(next);
    setLocaleState((current) =>
      current.source === "default" ? { locale: next, source: "account" } : current,
    );
  }, []);

  return (
    <LocaleContext.Provider value={{ locale, localeSource, t, setLocale, adoptAccountLocale }}>
      <Suspense fallback={null}>
        <LocaleSearchObserver sync={sync} />
      </Suspense>
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale() {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error("useLocale must be used within LocaleProvider");
  return ctx;
}
