"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { getAdminInvites, type AdminInviteTotals } from "@/lib/api";
import { invitedJoinRateLabel, invitesPerInviterLabel } from "@/lib/adminInvites";

/**
 * 대결 초대 카드 — 초대 링크로 가입한 사람, 데려온 초대자, 초대받은 레이스 참가.
 * 링크 방문 수는 서버에 없다(GA4 race_invite_opened). 실패해도 다른 카드는 그대로 둔다.
 */
export function InviteSection({ user }: { user: User }) {
  const [data, setData] = useState<AdminInviteTotals | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getAdminInvites(user)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const stats: { label: string; value: string }[] = data
    ? [
        { label: "초대로 가입", value: `${data.invited}명` },
        { label: "데려온 초대자", value: `${data.inviters}명` },
        { label: "초대자 1명당", value: invitesPerInviterLabel(data) ?? "—" },
        { label: "그 레이스 참가", value: invitedJoinRateLabel(data) ?? "—" },
      ]
    : [];

  return (
    <section className="mb-8 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <div className="border-b border-zinc-100 px-5 py-4">
        <h2 className="font-semibold text-zinc-900">대결 초대</h2>
        <p className="mt-1 text-xs text-zinc-400">초대 링크(?inv=)로 가입한 사람 · 운영자가 초대받은 경우 제외</p>
      </div>
      {failed ? (
        <div className="px-5 py-8 text-sm text-red-600">대결 초대를 불러오지 못했습니다.</div>
      ) : !data ? (
        <div className="px-5 py-8 text-sm text-zinc-400">대결 초대를 집계하는 중...</div>
      ) : (
        <dl className="grid grid-cols-2 gap-3 px-5 py-5 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl bg-zinc-50 px-3 py-3">
              <dt className="text-xs text-zinc-500">{s.label}</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums text-zinc-900">{s.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
