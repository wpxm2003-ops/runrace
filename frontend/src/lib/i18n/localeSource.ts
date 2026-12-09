export type LocaleSource =
  | "initial"
  | "path"
  | "link"
  | "context"
  | "stored"
  | "browser"
  | "default"
  | "account"
  | "user";

/**
 * An explicit URL selects the display language for this tab.
 * "default"(기기 언어가 하나도 지원되지 않아 고른 영어)도 서버에 쓰지 않는다 — 단서가 없어서 고른 값으로
 * 이미 ko로 가입한 계정의 언어(푸시 언어·크루 접근)를 덮으면 안 된다. 대신 계정 언어를 화면에 쓴다.
 */
export function shouldSyncLocaleToServer(source: LocaleSource): boolean {
  return (
    source !== "initial" &&
    source !== "path" &&
    source !== "link" &&
    source !== "context" &&
    source !== "default"
  );
}

/**
 * 화면 언어가 기본값("default")뿐일 때 로그인 계정에 저장된 언어로 바꿀지 — 바꿀 언어 또는 null.
 * 계정 언어는 가입 때 고른 화면 언어거나(카카오는 ko) 사용자가 고른 언어라, 기본값보다 확실한 단서다.
 */
export function accountLocaleToAdopt<L extends string>(
  source: LocaleSource,
  locale: L,
  accountLang: string | null | undefined,
  supported: readonly L[],
): L | null {
  if (source !== "default") return null;
  if (!accountLang || accountLang === locale) return null;
  return supported.includes(accountLang as L) ? (accountLang as L) : null;
}
