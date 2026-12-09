import { describe, expect, it } from "vitest";
import { accountLocaleToAdopt, shouldSyncLocaleToServer } from "@/lib/i18n/localeSource";

describe("shouldSyncLocaleToServer", () => {
  it.each(["path", "link", "context"] as const)(
    "does not persist the display language selected by %s",
    (source) => expect(shouldSyncLocaleToServer(source)).toBe(false),
  );

  it("waits until the client preference source has been resolved", () => {
    expect(shouldSyncLocaleToServer("initial")).toBe(false);
  });

  it("does not persist the English fallback over the account language", () => {
    expect(shouldSyncLocaleToServer("default")).toBe(false);
  });

  it.each(["stored", "browser", "account", "user"] as const)(
    "keeps the existing sync behavior for %s locale selection",
    (source) => {
      expect(shouldSyncLocaleToServer(source)).toBe(true);
    },
  );
});

describe("accountLocaleToAdopt", () => {
  const codes = ["ko", "en", "es", "ja", "zh"] as const;

  it("uses a Korean account's language when the screen only has the English fallback", () => {
    expect(accountLocaleToAdopt("default", "en", "ko", codes)).toBe("ko");
  });

  it.each(["stored", "browser", "user", "path", "link", "context", "initial"] as const)(
    "keeps a language chosen by %s",
    (source) => expect(accountLocaleToAdopt(source, "en", "ko", codes)).toBeNull(),
  );

  it("ignores missing, equal or unsupported account languages", () => {
    expect(accountLocaleToAdopt("default", "en", null, codes)).toBeNull();
    expect(accountLocaleToAdopt("default", "en", "en", codes)).toBeNull();
    expect(accountLocaleToAdopt("default", "en", "de", codes)).toBeNull();
  });
});
