import { localeEntryConfig, resolveEntryLocale } from "./localeEntry";

// A parser-executed head script keeps the static SEO body available and prevents
// the wrong language from painting while the exported app hydrates.
export const localeEntryScript = `(() => {
  const root = document.documentElement;
  const resolveLocale = ${resolveEntryLocale.toString()};
  const { locale } = resolveLocale(location.pathname, ${JSON.stringify(localeEntryConfig)}, window);
  if (locale !== root.lang) {
    root.setAttribute('data-locale-pending', '');
    // 하이드레이션이 늦거나 실패해도 빈 화면이 오래 남지 않게 하는 안전장치(정상이면 그 전에 풀린다).
    setTimeout(() => root.removeAttribute('data-locale-pending'), 3000);
  }
})();`;
