export type LocaleSource =
  | "initial"
  | "path"
  | "link"
  | "context"
  | "stored"
  | "browser"
  | "default"
  | "user";

/** An explicit URL selects the display language for this tab. */
export function shouldSyncLocaleToServer(source: LocaleSource): boolean {
  return source !== "initial" && source !== "path" && source !== "link" && source !== "context";
}
