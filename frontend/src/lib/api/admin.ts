import type { User } from "firebase/auth";
import { apiFetch } from "./client";

export function checkAdminAccess(user: User, signal?: AbortSignal) {
  return apiFetch<void>("/api/admin/access", { user, signal, redirectOn401: false, expectedStatus: 204 });
}

export type AdminMember = {
  displayName: string | null;
  nickname: string | null;
  provider: string | null;
  pushEnabled: boolean;
  /** UI·푸시 문구 언어(users.lang_cd). */
  langCd: string | null;
  /** 기기에서 수집한 IANA 타임존 — 해외 사용자 분포 파악용. */
  timeZone: string | null;
  createdAt: string;
};

export type AdminWorkout = {
  id: number;
  displayName: string | null;
  distanceM: number;
  durationSec: number;
  startedAt: string;
  endedAt: string;
  createdAt: string;
  hasImage: boolean;
  hasMemo: boolean;
};

export type AdminFeedback = {
  id: number;
  userDisplayName: string | null;
  type: "IDEA" | "INCONVENIENCE" | "BUG" | "ETC";
  title: string;
  content: string;
  imageUrls: string[];
  status: "OPEN" | "CHECKING" | "DONE" | "CLOSED";
  pageUrl: string | null;
  userAgent: string | null;
  appVersion: string | null;
  createdAt: string;
};

export type AdminActivity = {
  id: number;
  displayName: string | null;
  actionType: string;
  targetType: string;
  occurredAt: string;
};

export type AdminDashboard = {
  members: AdminMember[];
  workouts: AdminWorkout[];
  activities: AdminActivity[];
  feedback: AdminFeedback[];
};

export function getAdminDashboard(user: User) {
  return apiFetch<AdminDashboard>("/api/admin/dashboard", {
    user,
    redirectOn401: false,
  });
}

/** D-n 한 칸 — 판정 가능한 가입자(분모)와 그 날 활동한 가입자(분자). */
export type AdminRetentionCell = { eligible: number; retained: number };

export type AdminRetentionRates = {
  d1: AdminRetentionCell;
  d7: AdminRetentionCell;
  d30: AdminRetentionCell;
};

export type AdminActiveUsers = {
  /** 오늘(진행 중) 활동한 사용자 수. */
  dau: number;
  /** 어제까지 최근 7일 일평균. 판정할 날이 없으면 null. */
  avgDau7d: number | null;
  /** 평균에 쓴 날 수(방문 기준은 수집 첫날 제외라 7보다 작을 수 있다). */
  avgDauDays: number;
  /** 오늘 포함 최근 7일 활동 사용자 수. */
  wau: number;
  /** 오늘 포함 최근 30일 활동 사용자 수. */
  mau: number;
};

export type AdminRetentionCohort = {
  /** 가입 주 월요일(yyyy-MM-dd). */
  weekStart: string;
  weekEnd: string;
  size: number;
  visits: AdminRetentionRates;
  runs: AdminRetentionRates;
};

/** GET /api/admin/retention — 방문 기준(visits)과 달리기 기준(runs)을 나란히 낸다. */
export type AdminRetention = {
  /** 기준일(KST 오늘, yyyy-MM-dd). */
  referenceDate: string;
  referenceTimeZone: string;
  /** 첫 방문 핑을 받은 날(KST, 보통 배포일). 아직 없으면 null. 판정은 그 다음 날부터. */
  visitCollectionStartDate: string | null;
  /** 방문 기준으로 판정하는 첫 날. WAU·MAU 창의 첫날이 이보다 이르면 부분값. 없으면 null. */
  visitCompleteFromDate: string | null;
  newSignups7d: number;
  visits: AdminActiveUsers;
  runs: AdminActiveUsers;
  /** 최근 가입 주부터 8주. */
  cohorts: AdminRetentionCohort[];
  gpsReturn?: {
    weekStart: string;
    eligible: number;
    ranAgain: number;
    eligibleWithVisitCoverage: number;
    visitOnly: number;
  }[];
};

export function getAdminRetention(user: User) {
  return apiFetch<AdminRetention>("/api/admin/retention", {
    user,
    redirectOn401: false,
  });
}

/**
 * 가입 경로 한 행. kind로 경로 종류를 나눈다.
 * - source: 링크에 출처가 있었다(UTM·앱 내부 링크). source·medium이 그 값
 * - referral: 출처 없이 바깥 사이트에서 넘어왔다. source가 그 도메인
 * - direct: 출처도 referrer도 없었다
 * - unreported: 클라이언트가 경로를 보고하지 않았다
 */
export type AdminAcquisitionRow = {
  kind: "source" | "referral" | "direct" | "unreported";
  source: string | null;
  medium: string | null;
  signups: number;
  /** 가입 7일(7×24시간) 안에 첫 운동을 한 가입자 수(아직 7일이 안 지난 사람 포함). */
  firstWorkout7d: number;
  /** 가입 후 7일이 지나 판정이 끝난 가입자 수(비율의 분모). */
  eligible: number;
  /** 판정이 끝난 가입자 중 7일 안에 첫 운동을 한 수(비율의 분자). */
  firstWorkout7dEligible: number;
};

/** GET /api/admin/acquisition — 가입 경로 수집(V77) 이후 가입자, 운영자 제외. */
export type AdminAcquisition = {
  /** 집계 시각(ISO-8601). */
  referenceTime: string;
  totalSignups: number;
  rows: AdminAcquisitionRow[];
};

export function getAdminAcquisition(user: User) {
  return apiFetch<AdminAcquisition>("/api/admin/acquisition", {
    user,
    redirectOn401: false,
  });
}

/**
 * GET /api/admin/invites — 대결 초대 성사 합계. 운영자가 초대받은 행은 빼고, 운영자가 보낸
 * 초대는 센다.
 */
export type AdminInviteTotals = {
  /** 초대 링크로 가입한 사람 수. */
  invited: number;
  /** 한 명이라도 데려온 초대자 수. */
  inviters: number;
  /** 초대받은 레이스에 참가한 사람 수. */
  joinedInvitedRace: number;
};

export function getAdminInvites(user: User) {
  return apiFetch<AdminInviteTotals>("/api/admin/invites", {
    user,
    redirectOn401: false,
  });
}
