"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";

/**
 * /sb 카드 공용 불러오기. 카드마다 따로 불러와 하나가 실패해도 다른 카드는 그대로 둔다.
 * user가 바뀌면 다시 불러오지만 이전 data·failed를 비우지는 않는다(관리자 화면이라 계정 전환이 드물다).
 * fetcher는 모듈 함수처럼 바뀌지 않는 값을 넘긴다 — 렌더마다 새 함수면 매번 다시 불러온다.
 */
export function useAdminLoad<T>(fetcher: (user: User) => Promise<T>, user: User) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetcher(user)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [fetcher, user]);

  return { data, failed };
}
