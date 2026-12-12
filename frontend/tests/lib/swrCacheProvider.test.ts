import { unstable_serialize } from "swr";
import { unstable_serialize as unstable_serializeInfinite } from "swr/infinite";
import { describe, expect, it } from "vitest";
import { isPersistentSwrCacheKey } from "@/lib/swrCacheProvider";

describe("isPersistentSwrCacheKey", () => {
  it.each([
    '@"challenges-page",null,"ko","active",0,',
    '$inf$@"challenges-page",null,"ko","active",0,',
    '@"challenges-mine-page","uid","active",0,',
    '@"crew-races","uid","active",0,',
  ])("does not persist race list cache: %s", (key) => {
    expect(isPersistentSwrCacheKey(key)).toBe(false);
  });

  it.each([
    '@"challenge",12,"uid",',
    '@"me","uid",',
    '@"workouts","uid",',
  ])("keeps other cache entries persistent: %s", (key) => {
    expect(isPersistentSwrCacheKey(key)).toBe(true);
  });
});

/**
 * 비공개 응답 키를 SWR 자신의 직렬화로 만들어 정규식과 맞춰 본다 — SWR이 직렬화 형식을 바꾸면
 * 가져온 기록이 localStorage에 남는 것을 여기서 잡는다. swr/subscription은 직렬화 함수를 내보내지
 * 않아 같은 접두어("$sub$", dist/subscription의 SUBSCRIPTION_PREFIX)를 직접 붙인다.
 */
describe("isPersistentSwrCacheKey — SWR 직렬화 키", () => {
  const privateKeys: ReadonlyArray<readonly [string, readonly unknown[]]> = [
    ["legacy NSM block", ["nsm-block-report", 7]],
    ["owner NSM block", ["nsm-block-report", "uid-a", 7]],
    ["owner NSM report", ["nsm-my-report", "uid-a"]],
    ["NSM weekly progress", ["nsm-weekly-progress", "uid-a"]],
    ["training plan", ["training-plan", "uid-a"]],
    ["workout-share", ["workout-share", 7]],
    ["challenge workouts", ["challenge", 12, "workouts"]],
    ["pending approvals", ["challenge", 12, "pending-approvals", "uid-a"]],
    ["rejected approvals", ["challenge", 12, "rejected-approvals", "uid-a"]],
  ];
  const variants: ReadonlyArray<readonly [string, (key: readonly unknown[]) => string]> = [
    ["plain", (key) => unstable_serialize(key)],
    ["$inf$", (key) => unstable_serializeInfinite(() => key)],
    ["$sub$", (key) => "$sub$" + unstable_serialize(key)],
  ];

  for (const [name, key] of privateKeys) {
    it.each(variants)(`does not persist private ${name} (%s)`, (_variant, serialize) => {
      const serialized = serialize(key);
      expect(serialized).not.toBe("");
      expect(isPersistentSwrCacheKey(serialized)).toBe(false);
    });
  }

  it.each(variants)("keeps public challenge detail persistent (%s)", (_variant, serialize) => {
    expect(isPersistentSwrCacheKey(serialize(["challenge", 12, "uid-a"]))).toBe(true);
  });
});
