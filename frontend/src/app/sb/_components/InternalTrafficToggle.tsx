"use client";

import { useEffect, useState } from "react";
import {
  internalTrafficState,
  markInternalTraffic,
  optOutInternalTraffic,
  type InternalTrafficState,
} from "@/lib/analytics";

const stateLabel: Record<InternalTrafficState, string> = {
  internal: "내부 트래픽으로 표시됨 — 이 기기의 GA4 이벤트는 집계에서 빠집니다.",
  opted_out: "표시 꺼짐 — 이 기기도 일반 사용자처럼 GA4에 집계됩니다.",
  unknown: "판정 전 — 운영자 계정으로 로그인하면 자동으로 표시됩니다.",
};

/**
 * 이 기기의 GA4 내부 트래픽 표시 상태와 켜고 끄는 버튼. 운영자 로그인 때 자동으로 켜지고,
 * 일반 사용자처럼 집계되는지 확인할 때만 끈다(끈 뒤에는 새로고침해야 현재 세션에서도 빠진다).
 */
export function InternalTrafficToggle() {
  const [state, setState] = useState<InternalTrafficState | null>(null);

  useEffect(() => {
    setState(internalTrafficState());
  }, []);

  if (state === null) return null;

  const toggle = async () => {
    if (state === "internal") {
      optOutInternalTraffic();
      window.location.reload();
      return;
    }
    await markInternalTraffic();
    setState(internalTrafficState());
  };

  return (
    <section className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-4 shadow-sm">
      <div>
        <h2 className="font-semibold text-zinc-900">이 기기의 GA4 내부 트래픽</h2>
        <p className="mt-1 text-xs text-zinc-500">{stateLabel[state]}</p>
      </div>
      <button
        type="button"
        onClick={() => void toggle()}
        className="rounded-pill border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
      >
        {state === "internal" ? "표시 끄기" : "내부로 표시"}
      </button>
    </section>
  );
}
