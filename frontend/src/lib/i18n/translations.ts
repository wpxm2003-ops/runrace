import { en } from "./locales/en";
import { es } from "./locales/es";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { zh } from "./locales/zh";
import type { Locale, Translations } from "./translationTypes";

export type { Locale, Translations } from "./translationTypes";
export { LOCALES } from "./localeEntry";

/** 언어별 사전. 기존 translations[locale] 공개 API를 유지한다. */
export const translations = {
  ko,
  en,
  es,
  ja,
  zh,
} satisfies Record<Locale, Translations>;
