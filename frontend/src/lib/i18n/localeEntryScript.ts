import { localeEntryConfig, resolveEntryLocale } from "./localeEntry";

// A parser-executed head script keeps the static SEO body available and prevents
// the wrong language from painting while the exported app hydrates.
export const localeEntryScript = `(() => {
  const root = document.documentElement;
  const resolveLocale = ${resolveEntryLocale.toString()};
  const { locale } = resolveLocale(location.pathname, ${JSON.stringify(localeEntryConfig)}, window);
  if (locale !== root.lang) {
    root.setAttribute('data-locale-pending', '');
    setTimeout(() => root.removeAttribute('data-locale-pending'), 10000);
  }
})();`;
