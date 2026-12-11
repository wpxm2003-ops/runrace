/**
 * 단수·복수 고르기 — Intl.PluralRules로 언어 규칙에 맞는 형태를 고른다.
 * 영어·스페인어는 1이 단수(one), 나머지가 복수(other)다. 한·중·일은 구분이 없어 쓰지 않는다.
 */
const rules = new Map<string, Intl.PluralRules>();

export function plural(locale: "en" | "es", n: number, one: string, other: string): string {
  let r = rules.get(locale);
  if (!r) {
    r = new Intl.PluralRules(locale);
    rules.set(locale, r);
  }
  return r.select(n) === "one" ? one : other;
}
