import { describe, expect, it } from "vitest";
import { shouldSyncLocaleToServer } from "@/lib/i18n/localeSource";

describe("shouldSyncLocaleToServer", () => {
  it.each(["path", "link", "context"] as const)(
    "does not persist the display language selected by %s",
    (source) => expect(shouldSyncLocaleToServer(source)).toBe(false),
  );

  it("waits until the client preference source has been resolved", () => {
    expect(shouldSyncLocaleToServer("initial")).toBe(false);
  });

  it.each(["stored", "browser", "default", "user"] as const)(
    "keeps the existing sync behavior for %s locale selection",
    (source) => {
      expect(shouldSyncLocaleToServer(source)).toBe(true);
    },
  );
});
