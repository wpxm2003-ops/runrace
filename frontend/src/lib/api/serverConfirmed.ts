"use client";

import { useEffect, useState } from "react";

type State = { key: string | null; seen: boolean; done: boolean };

/**
 * 이 화면이 마운트된 뒤 현재 키(= 현재 사용자)로 서버 응답을 한 번 받았는지.
 *
 * SWR은 캐시된 값을 먼저 그리고 뒤에서 다시 받는다. 가져온(Health Connect) 기록은 소유자·레이스
 * 구성원에게만 보여야 하므로, 캐시에 남은 값이 아니라 이번 요청의 응답으로 확인된 뒤에만 그린다.
 * 키가 바뀌면(계정 전환 등) 처음부터 다시 확인한다. 요청이 실패하면 확인되지 않은 것으로 본다.
 *
 * 전제: 훅이 마운트될 때마다 실제로 요청이 나가야 한다(dedupingInterval 0, revalidateOnMount).
 */
export function useServerConfirmed(key: string | null, isValidating: boolean, hasError: boolean): boolean {
  const [state, setState] = useState<State>({ key, seen: false, done: false });
  const current: State = state.key === key ? state : { key, seen: false, done: false };

  useEffect(() => {
    setState((prev) => {
      const base: State = prev.key === key ? prev : { key, seen: false, done: false };
      if (isValidating) return base.seen ? base : { ...base, seen: true };
      if (base.seen && !base.done) return { ...base, done: true };
      return base;
    });
  }, [key, isValidating]);

  return key != null && current.done && !hasError;
}
