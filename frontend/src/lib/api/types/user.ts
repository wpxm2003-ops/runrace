export type MeResponse = {
  id: string;
  firebaseUid: string;
  email: string | null;
  displayName: string | null;
  nickname: string | null;
  provider: string | null;
  langCd: string;
  timeZone: string;
  /** 거리 단위(km/mi). 앱이 아직 알려 주지 않았으면 null — 서버는 푸시를 km로 보낸다. */
  distanceUnit: "km" | "mi" | null;
};
