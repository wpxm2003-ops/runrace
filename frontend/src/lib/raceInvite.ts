import type { User } from "firebase/auth";
import { apiFetch } from "./api/client";
import { parseAcquisition, rememberAcquisitionTouch, TOUCH_TTL_MS } from "./acquisition";
import { challengeDetailHref } from "./challengeRoute";
import { parsePositiveIntId } from "./routeId";
import { track } from "./analytics";
import { localJson } from "./safeStorage";
import { safeReturnPath } from "./authLogin";
import { LOCALE_PARAM } from "./i18n/localeEntry";
import type { Locale } from "./i18n/translationTypes";

/**
 * 대결 초대 링크 — 레이스 공유 링크에 보낸 사람(users.id)을 붙여 데려온 사람을 기록한다.
 *
 * 1. 공유 미리보기는 검증한 초대자(inv)와 표시 언어(lang)를 레이스 상세로 전달한다.
 * 2. 받은 사람이 링크를 열면 초대를 이 기기에 보관하고, 가입 경로를
 *    `source=invite, campaign=race:<id>`로 남긴다(acquisition, docs/analytics-events.md 2-1절).
 *    카카오톡 인앱 브라우저처럼 로그인을 다른 브라우저에서 이어 가도 잃지 않게, 로그인 화면
 *    주소의 return 경로에 실린 초대도 읽는다.
 * 3. 로그인하면 보관한 초대를 한 번 서버에 보낸다(reportRaceInvite). 서버는 가입 24시간 안의
 *    계정에, 계정당 한 번, 자기 자신이 아닌 초대자만 저장한다.
 *
 * 보상은 없다. 저장하는 것은 보낸 사람 id·레이스 id·보관 시각뿐이다.
 */
export const INVITE_PARAM = "inv";

export type RaceInvite = {
  inviterId: string;
  challengeId: number;
};

type StoredInvite = RaceInvite & { capturedAt: number };

const INVITE_KEY = "runrace_race_invite";
const inviteStore = localJson<StoredInvite>(INVITE_KEY);

/** 보관한 초대의 유효 기간 — 가입 경로와 같다. */
export const INVITE_TTL_MS = TOUCH_TTL_MS;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHALLENGE_PATH_RE = /^\/(?:api\/share\/)?challenges\/(\d{1,18})\/?$/;

export function isInviterId(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** 초대 표시와 현재 화면 언어를 담은 레이스 공유 미리보기 링크. */
export function raceShareUrl(appUrl: string, challengeId: number, inviterId?: string | null, locale?: Locale): string {
  const path = raceReturnPath(challengeId, inviterId);
  if (!locale) return `${appUrl}/api/share${path}`;
  return `${appUrl}/api/share${path}${path.includes("?") ? "&" : "?"}${LOCALE_PARAM}=${locale}`;
}

/** 로그인과 앱 링크 변환을 거쳐도 상세 주소의 언어·유입 쿼리와 초대자를 이어 간다. */
export function raceReturnPath(challengeId: number, inviterId?: string | null, search = "", hash = ""): string {
  const params = new URLSearchParams(search);
  if (isInviterId(inviterId)) params.set(INVITE_PARAM, inviterId.toLowerCase());
  else params.delete(INVITE_PARAM);
  const query = params.toString();
  return `${challengeDetailHref(challengeId)}${query ? `?${query}` : ""}${hash}`;
}

/**
 * 1:1 대결이 아직 상대를 기다리는지 — 정원 2명, 크루 레이스 아님, 참가자 1명, 시작 전.
 * 참가는 시작 전에만 되므로 이때만 "대결 신청 보내기"를 띄운다(레이스 생성 직후 이동에도 쓴다).
 */
export function isDuelAwaitingOpponent(
  race: { maxMembers: number; startAt: string; crew: boolean; memberCount?: number },
  now: number = Date.now(),
): boolean {
  const start = Date.parse(race.startAt);
  return (
    race.maxMembers === 2 &&
    !race.crew &&
    (race.memberCount ?? 1) < 2 &&
    Number.isFinite(start) &&
    start > now
  );
}

function parsePath(url: URL, depth: number): RaceInvite | null {
  if (depth < 1 && url.pathname.replace(/\/$/, "") === "/login") {
    // 로그인 화면과 같은 기준으로 같은 출처 경로만 따른다(`//`·역슬래시·제어문자 우회 차단).
    const ret = safeReturnPath(url.searchParams.get("return"));
    if (ret === "/") return null;
    try {
      return parsePath(new URL(ret, url.origin), depth + 1);
    } catch {
      return null;
    }
  }
  const match = url.pathname.match(CHALLENGE_PATH_RE);
  if (!match) return null;
  const challengeId = parsePositiveIntId(match[1]);
  const inviterId = url.searchParams.get(INVITE_PARAM)?.trim();
  if (challengeId == null || !isInviterId(inviterId)) return null;
  return { inviterId: inviterId.toLowerCase(), challengeId };
}

/**
 * 주소에서 초대를 읽는다. 레이스 상세(`/challenges/<id>?inv=`)·공유 미리보기
 * (`/api/share/challenges/<id>?inv=`)·그 경로로 돌아갈 로그인 화면(`/login?return=...`)을 본다.
 */
export function parseRaceInvite(href: string): RaceInvite | null {
  try {
    return parsePath(new URL(href, "https://runrace.co.kr"), 0);
  } catch {
    return null;
  }
}

/**
 * 주소에 초대가 있으면 보관하고 가입 경로를 초대로 남긴다. 같은 초대를 다시 열면 시각만
 * 새로 하고, 다른 초대 링크를 열면 마지막 링크로 바꾼다(가입 직전에 누른 링크가 데려온 것).
 *
 * @return 초대를 읽었으면 그 값
 */
export function captureRaceInvite(
  href: string,
  referrer = "",
  ownHost = "",
  now: number = Date.now(),
): RaceInvite | null {
  const invite = parseRaceInvite(href);
  if (!invite) return null;

  const stored = inviteStore.get();
  const isNew =
    !stored || stored.inviterId !== invite.inviterId || stored.challengeId !== invite.challengeId;
  inviteStore.set({ ...invite, capturedAt: now });

  const { referrerDomain } = parseAcquisition(href, referrer, ownHost);
  rememberAcquisitionTouch(
    { source: "invite", campaign: `race:${invite.challengeId}`, referrerDomain },
    now,
    { overrideUnsourced: true },
  );
  if (isNew) void track("race_invite_opened", { challengeId: invite.challengeId });
  return invite;
}

/** 현재 페이지 주소로 초대를 보관한다. 앱 부팅 때와 레이스 상세 진입 때 부른다. */
export function captureRaceInviteFromLocation(now: number = Date.now()): RaceInvite | null {
  if (typeof window === "undefined") return null;
  const referrer = typeof document === "undefined" ? "" : document.referrer || "";
  return captureRaceInvite(window.location.href, referrer, window.location.hostname, now);
}

/** 보관 중인 초대(유효 기간 안). */
export function storedRaceInvite(now: number = Date.now()): RaceInvite | null {
  const stored = inviteStore.get();
  if (!stored || typeof stored.capturedAt !== "number" || now - stored.capturedAt > INVITE_TTL_MS) {
    return null;
  }
  if (!isInviterId(stored.inviterId) || !Number.isSafeInteger(stored.challengeId)) return null;
  return { inviterId: stored.inviterId, challengeId: stored.challengeId };
}

/** 보관한 초대를 버린다 — 자기 링크를 연 경우 등. */
export function clearRaceInvite(): void {
  inviteStore.remove();
}

let inFlight: { uid: string; promise: Promise<void> } | null = null;

/**
 * 로그인 사용자에게 보관한 초대가 있으면 한 번 보고한다(POST /api/me/invite). 서버가 저장했든
 * 거절했든(기존 회원·자기 초대·중복) 응답을 받으면 보관한 초대를 지운다. 네트워크 실패면
 * 남겨 두고 다음 부팅·상세 진입 때 다시 보낸다. 측정용이라 401이어도 로그인 화면으로 보내지 않는다.
 */
export function reportRaceInvite(user: User, now: number = Date.now()): Promise<void> {
  if (inFlight?.uid === user.uid) return inFlight.promise;
  const invite = storedRaceInvite(now);
  if (!invite) {
    inviteStore.remove();
    return Promise.resolve();
  }

  const promise = apiFetch<{ recorded: boolean }>("/api/me/invite", {
    method: "POST",
    user,
    body: { inviterId: invite.inviterId, challengeId: invite.challengeId },
    redirectOn401: false,
  })
    .then((res) => {
      // 보내는 사이에 다른 초대 링크를 열었으면 그 값은 남긴다.
      const current = inviteStore.get();
      if (current?.inviterId === invite.inviterId && current.challengeId === invite.challengeId) {
        inviteStore.remove();
      }
      if (res?.recorded) void track("race_invite_signup", { challengeId: invite.challengeId });
    })
    .catch(() => {
      // 다음 부팅 때 재시도
    })
    .finally(() => {
      // uid가 아니라 이 요청인지로 비운다 — A 진행 중 B를 거쳐 A가 다시 보낸 요청의 자리를
      // 처음 A 요청이 끝나며 지우면 세 번째 A 호출이 중복 전송된다.
      if (inFlight?.promise === promise) inFlight = null;
    });
  inFlight = { uid: user.uid, promise };
  return promise;
}
