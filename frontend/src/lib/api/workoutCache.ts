import { unstable_serialize } from "swr";
import { appMutate, getAppCacheKeys } from "@/lib/swrMutate";

/** Replacements can remove a workout from a different year or local date. */
export function invalidateSavedWorkouts(uid: string, removedIds: readonly number[] = []) {
  const yearPrefix = unstable_serialize(["workouts", uid]);
  const rangePrefix = unstable_serialize(["workouts", "range", uid]);
  const runningPrefix = unstable_serialize(["personal-running", uid]);
  const keys = new Set([
    unstable_serialize(["workouts", "summary", uid]),
    unstable_serialize(["personal-bests", uid]),
    unstable_serialize(["personal-running", uid]),
    unstable_serialize(["weekly-goal", uid]),
    ...removedIds.map((id) => unstable_serialize(["workout", id, uid])),
  ]);

  for (const key of getAppCacheKeys()) {
    // Restored entries may not have mounted yet, so match their serialized keys too.
    if (
      (key.startsWith(yearPrefix) && /^-?\d+,$/.test(key.slice(yearPrefix.length))) ||
      key.startsWith(rangePrefix) || key.startsWith(runningPrefix)
    ) {
      keys.add(key);
    }
  }
  for (const key of keys) {
    void appMutate(key, undefined).catch(() => {});
  }
}
