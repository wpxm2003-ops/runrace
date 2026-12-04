"use client";

import { parseChallengeId } from "@/lib/challengeRoute";
import { useLocale } from "@/lib/i18n";
import { useEffect } from "react";

/**
 * 예전 ?id= 링크 호환 — searchParams의 id를 파싱해 to(id)로 replace, 실패 시 /challenges로.
 * detail/edit 레거시 스텁이 목적지 함수만 다르게 주입해 공유한다.
 */
export function LegacyIdRedirect({ to }: { to: (id: number) => string }) {
  const { t } = useLocale();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = parseChallengeId(params.get("id"));
    params.delete("id");
    const query = params.toString();
    window.location.replace(`${id != null ? to(id) : "/challenges"}${query ? `?${query}` : ""}${window.location.hash}`);
  }, [to]);

  return (
    <div className="min-h-dvh flex items-center justify-center text-sm text-zinc-600">
      {t.loading}
    </div>
  );
}
