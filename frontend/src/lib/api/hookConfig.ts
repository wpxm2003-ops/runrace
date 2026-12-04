import type { User } from "firebase/auth";
import { getStoredAuthUid } from "@/lib/accessToken";
import { appMutate } from "@/lib/swrMutate";
import { reportClientError } from "./errors";
import { SWR_ERROR_RETRY } from "./swrConfig";

const onSwrError = (error: unknown) => {
  void reportClientError({
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? (error.stack ?? null) : null,
    kind: "swr",
  });
};

/** 캐시 키용 uid — 로그인 uid → 저장 토큰 uid → 익명 폴백(기본 null). */
export function cacheUid(
  user?: User | null,
  anonymous: string | null = null,
): string | null {
  return user?.uid ?? getStoredAuthUid() ?? anonymous;
}

/** [prefix, id, ...] 키 캐시 무효화. id 생략 시 prefix 전체. */
export function invalidateByPrefix(prefix: string, id?: string | number) {
  void appMutate(
    (key) => Array.isArray(key) && key[0] === prefix && (id === undefined || key[1] === id),
  );
}

export const BASE_CONFIG = {
  revalidateOnMount: true,
  revalidateOnFocus: false,
  keepPreviousData: true,
  dedupingInterval: 3000,
  onError: onSwrError,
  ...SWR_ERROR_RETRY,
};

export const COLD_CONFIG = { ...BASE_CONFIG, revalidateOnFocus: false };

/**
 * 보는 사람에 따라 내용이 달라지는 공개 응답(가져온 기록이 든 운동 공유·레이스 운동 목록).
 * 계정이 바뀔 때 이전 키의 값을 들고 있지 않고, 마운트할 때마다 실제로 다시 받는다
 * (useServerConfirmed가 이번 응답을 확인할 수 있게).
 */
export const PRIVATE_RESPONSE_CONFIG = {
  ...BASE_CONFIG,
  revalidateOnFocus: false,
  keepPreviousData: false,
  dedupingInterval: 0,
};

export const LIVE_CONFIG = {
  revalidateOnMount: true,
  revalidateOnFocus: true,
  keepPreviousData: true,
  dedupingInterval: 0,
  onError: onSwrError,
  ...SWR_ERROR_RETRY,
};

export const SWR_INFINITE_CONFIG = {
  revalidateFirstPage: true,
  revalidateOnFocus: true,
  keepPreviousData: true,
  persistSize: true,
  dedupingInterval: 0,
  ...SWR_ERROR_RETRY,
};
