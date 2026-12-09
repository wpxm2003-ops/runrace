import type { User } from "firebase/auth";
import { apiFetch } from "./api/client";
import { localJson, localText } from "./safeStorage";

/**
 * 가입 경로(유입 출처) 기록.
 *
 * 1. 첫 방문 때 주소의 utm_source·utm_medium·utm_campaign과 바깥 referrer 도메인을 이 기기에
 *    보관한다(captureAcquisitionFromLocation). 앱 링크로 앱이 열릴 때도 그 주소로 보관한다.
 * 2. 로그인하면 보관한 값을 한 번 서버에 보낸다(reportAcquisition). 서버는 가입 24시간 안의
 *    계정에만 처음 한 번 저장하므로, 기존 회원이 다시 로그인해도 경로가 바뀌지 않는다.
 *
 * 출처는 UTM 링크 전용이 아니다. 앱 안에서 만든 링크(예: 대결 초대)도
 * rememberAcquisitionTouch({ source: "invite", campaign: "race:123" })로 같은 칸을 쓴다.
 *
 * 저장하는 것은 위 네 값과 보관 시각뿐이다. referrer는 전체 주소가 아니라 도메인만 남기고
 * (검색어·경로 제외), 기기 정보·광고 ID는 다루지 않는다.
 */
export type AcquisitionFields = {
  source?: string;
  medium?: string;
  campaign?: string;
  referrerDomain?: string;
};

export type AcquisitionTouch = AcquisitionFields & {
  /** 보관한 시각(epoch ms). */
  capturedAt: number;
};

const TOUCH_KEY = "runrace_acq_touch";
/** 경로를 보고한 마지막 계정 uid. 같은 계정이면 다시 보내지 않는다. */
const REPORTED_KEY = "runrace_acq_reported";
const touchStore = localJson<AcquisitionTouch>(TOUCH_KEY);
const reportedStore = localText(REPORTED_KEY);

/** 보관한 첫 방문 정보의 유효 기간. 지나면 다음 방문을 새 첫 방문으로 본다. */
export const TOUCH_TTL_MS = 30 * 86_400_000;

const MAX_LENGTH = { source: 100, medium: 100, campaign: 150, referrerDomain: 255 } as const;

/**
 * 로그인 과정에서 거쳐 오는 사이트. 로그인하고 돌아온 페이지의 referrer가 이 도메인이어도
 * 유입 경로가 아니므로 버린다.
 */
const AUTH_REFERRER_SUFFIXES = [
  "accounts.google.com",
  "accounts.google.co.kr",
  "kauth.kakao.com",
  "accounts.kakao.com",
  "logins.daum.net",
  "firebaseapp.com",
  "web.app",
];

function hostKey(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

function matchesSuffix(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

function clean(value: string | null | undefined, max: number): string | undefined {
  if (value == null) return undefined;
  // 제어·서식 문자를 지우고 자른다(서버도 같은 규칙으로 다시 다듬는다).
  const trimmed = value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  if (!trimmed) return undefined;
  return Array.from(trimmed).slice(0, max).join("").trim() || undefined;
}

/**
 * 주소와 referrer에서 유입 정보를 뽑는다. 우리 사이트 안에서 넘어온 referrer와 로그인 중계
 * 사이트는 버린다. 값이 하나도 없으면 빈 객체(직접 유입).
 */
export function parseAcquisition(href: string, referrer: string, ownHost: string): AcquisitionFields {
  const fields: AcquisitionFields = {};
  try {
    const params = new URL(href).searchParams;
    const source = clean(params.get("utm_source"), MAX_LENGTH.source);
    const medium = clean(params.get("utm_medium"), MAX_LENGTH.medium);
    const campaign = clean(params.get("utm_campaign"), MAX_LENGTH.campaign);
    if (source) fields.source = source.toLowerCase();
    if (medium) fields.medium = medium.toLowerCase();
    if (campaign) fields.campaign = campaign;
  } catch {
    /* 잘못된 주소면 UTM 없음 */
  }

  if (referrer) {
    try {
      const host = hostKey(new URL(referrer).hostname);
      const own = hostKey(ownHost);
      const isAuth = AUTH_REFERRER_SUFFIXES.some((suffix) => matchesSuffix(host, suffix));
      if (host && host !== own && !isAuth && host.length <= MAX_LENGTH.referrerDomain) {
        fields.referrerDomain = host;
      }
    } catch {
      /* 잘못된 referrer는 무시 */
    }
  }
  return fields;
}

function isEmpty(fields: AcquisitionFields): boolean {
  return !fields.source && !fields.medium && !fields.campaign && !fields.referrerDomain;
}

export type RememberOptions = {
  /**
   * 보관한 값에 출처(source)가 없으면(바깥 referrer만 있거나 직접 유입) 이번 값으로 바꾼다.
   * 대결 초대처럼 링크 자체가 출처를 밝히는 경우에 쓴다 — 카카오톡 등에서 넘어온 referrer가 먼저
   * 보관돼도 초대 유입으로 센다. 보관한 referrer 도메인은 이번 값에 없으면 이어 받는다.
   */
  overrideUnsourced?: boolean;
};

/**
 * 첫 방문 정보를 보관한다. 이미 보관한 값이 있으면 그대로 둔다(첫 방문 우선). 다만
 * - 보관한 값이 30일이 지났거나,
 * - 보관한 값이 직접 유입(빈 값)인데 이번에 출처가 있으면
 * 이번 값으로 바꾼다. 주소창으로 한 번 둘러본 뒤 커뮤니티 링크로 다시 와 가입한 사람을
 * 커뮤니티 유입으로 세기 위해서다.
 *
 * @return 이번 값을 보관했으면 true
 */
export function rememberAcquisitionTouch(
  fields: AcquisitionFields,
  now: number = Date.now(),
  options: RememberOptions = {},
): boolean {
  const next: AcquisitionTouch = { capturedAt: now };
  if (fields.source) next.source = clean(fields.source, MAX_LENGTH.source)?.toLowerCase();
  if (fields.medium) next.medium = clean(fields.medium, MAX_LENGTH.medium)?.toLowerCase();
  if (fields.campaign) next.campaign = clean(fields.campaign, MAX_LENGTH.campaign);
  if (fields.referrerDomain) next.referrerDomain = clean(fields.referrerDomain, MAX_LENGTH.referrerDomain);

  const stored = touchStore.get();
  const expired = !stored || typeof stored.capturedAt !== "number" || now - stored.capturedAt > TOUCH_TTL_MS;
  if (expired || (isEmpty(stored) && !isEmpty(next))) {
    touchStore.set(next);
    return true;
  }
  if (options.overrideUnsourced && !stored.source && next.source) {
    if (!next.referrerDomain && stored.referrerDomain) next.referrerDomain = stored.referrerDomain;
    touchStore.set(next);
    return true;
  }
  return false;
}

/** 현재 페이지 주소와 referrer로 첫 방문 정보를 보관한다. 앱 부팅 때 한 번 부른다. */
export function captureAcquisitionFromLocation(now: number = Date.now()): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  rememberAcquisitionTouch(
    parseAcquisition(window.location.href, document.referrer || "", window.location.hostname),
    now,
  );
}

/**
 * 앱 링크(https://runrace.co.kr/...?utm_...)로 앱이 열렸을 때 그 주소의 UTM을 보관한다.
 * 앱 안 화면 이동은 페이지를 다시 읽지 않아 부팅 때 캡처로는 잡히지 않는다. referrer는 없다.
 */
export function captureAcquisitionFromUrl(url: string, now: number = Date.now()): void {
  const fields = parseAcquisition(url, "", "");
  if (isEmpty(fields)) return;
  rememberAcquisitionTouch(fields, now);
}

/** 테스트·디버그용: 지금 보관 중인 첫 방문 정보. */
export function storedAcquisitionTouch(): AcquisitionTouch | null {
  return touchStore.get();
}

let inFlight: { uid: string; promise: Promise<void> } | null = null;

/**
 * 로그인 사용자의 가입 경로를 한 번 보고한다(POST /api/me/acquisition). 보관한 첫 방문 정보가
 * 없으면 보내지 않는다. 성공하면 같은 계정으로는 다시 보내지 않고 보관한 값을 지운다
 * (서버가 기존 회원이라 저장하지 않은 경우도 성공으로 본다).
 *
 * 실패하면 다음 부팅 때 다시 시도한다. 측정용이라 실패해도 화면 흐름을 막지 않고, 401이어도
 * 로그인 화면으로 보내지 않는다.
 */
export function reportAcquisition(user: User): Promise<void> {
  if (reportedStore.get() === user.uid) return Promise.resolve();
  if (inFlight?.uid === user.uid) return inFlight.promise;
  const touch = touchStore.get();
  if (!touch) return Promise.resolve();

  const { source, medium, campaign, referrerDomain } = touch;
  const promise = apiFetch<unknown>("/api/me/acquisition", {
    method: "POST",
    user,
    body: { source, medium, campaign, referrerDomain },
    redirectOn401: false,
  })
    .then(() => {
      reportedStore.set(user.uid);
      touchStore.remove();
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
