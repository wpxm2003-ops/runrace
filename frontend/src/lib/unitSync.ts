import type { DistanceUnit } from "./units";

/**
 * 화면 단위가 어디서 왔는지.
 * - stored: 이 기기에서 사용자가 직접 고른 값(localStorage)
 * - guessed: 고른 적이 없어 기기 지역으로 추측한 값(미국=mi, 그 외 km)
 * - account: 로그인 계정에 저장된 값을 따른 것
 */
export type UnitSource = "stored" | "guessed" | "account";

export type UnitSyncAction = {
  /** 화면 단위를 계정 값으로 바꾼다. */
  adopt?: DistanceUnit;
  /** 계정(users.distance_unit)에 이 단위를 저장한다 — 푸시 거리 표기에 쓰인다. */
  push?: DistanceUnit;
};

function isUnit(value: unknown): value is DistanceUnit {
  return value === "km" || value === "mi";
}

/**
 * 화면 단위와 계정 단위를 맞추는 방법. 직접 고른 값은 계정에 쓰고, 추측한 값은 계정 값이 있으면 그것을 따른다
 * (다른 기기에서 고른 mi를 이 기기의 추측 km로 덮지 않게). 계정 값이 없으면 지금 단위를 계정에 쓴다.
 */
export function unitSyncAction(
  source: UnitSource | null,
  local: DistanceUnit,
  account: string | null | undefined,
): UnitSyncAction {
  if (source === null) return {};
  if (source === "stored") return account === local ? {} : { push: local };
  if (isUnit(account)) return account === local ? {} : { adopt: account };
  return { push: local };
}
