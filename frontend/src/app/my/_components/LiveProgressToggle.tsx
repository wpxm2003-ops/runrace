"use client";

import { useState } from "react";
import type { User } from "firebase/auth";
import { Card } from "@/app/_components/ui/Card";
import { Switch } from "@/app/_components/ui/Switch";
import { useLiveProgressSetting, setLiveProgressSetting } from "@/lib/api";
import type { LiveProgressSetting } from "@/lib/api/types";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";
import { isCrewAvailable } from "@/lib/crewAccess";
import { toast } from "sonner";

/**
 * 실시간 진행률 공유 토글 — 공개 레이스·크루 레이스를 각각 켜고 끈다. 둘 다 기본 켜짐이고,
 * 축을 나눈 건 노출 범위가 달라서다(공개=인증된 아무나 / 크루=폐쇄 로스터). 한쪽만 끄고 싶은
 * 사람이 있으므로 한 개로 합치지 않는다.
 */
export function LiveProgressToggle({ user }: { user: User }) {
  const { t, locale } = useLocale();
  const { data, isLoading, mutate } = useLiveProgressSetting(user);
  const [saving, setSaving] = useState<keyof LiveProgressSetting | null>(null);

  const current: LiveProgressSetting = {
    publicEnabled: data?.publicEnabled ?? true,
    crewEnabled: data?.crewEnabled ?? true,
  };

  async function onToggle(key: keyof LiveProgressSetting) {
    if (isLoading || saving) return;
    const next = !current[key];
    setSaving(key);
    void mutate({ ...current, [key]: next }, { revalidate: false }); // 낙관적 업데이트
    try {
      // 누른 축만 보낸다 — 두 필드를 함께 보내면 다른 축의 낡은 값까지 덮어쓴다.
      await setLiveProgressSetting(user, { [key]: next });
      void track("live_progress_toggle", { scope: key, enabled: next });
    } catch {
      void mutate(); // 실패 시 서버 값으로 되돌림
      toast.error(t.error_occurred);
    } finally {
      setSaving(null);
    }
  }

  // 설명은 두지 않는다 — 제목("실시간 진행률 공유")이 이미 무엇을 켜고 끄는지 말하고,
  // 축마다 같은 말을 반복하면 길기만 하다.
  const rows: { key: keyof LiveProgressSetting; label: string }[] = [
    { key: "publicEnabled", label: t.my_live_sharing_public_label },
    // 크루는 한국어 전용 기능이라 다른 언어에선 크루 축을 보이지 않는다(서버 값은 그대로 둔다).
    ...(isCrewAvailable(locale) ? [{ key: "crewEnabled" as const, label: t.my_live_sharing_crew_label }] : []),
  ];

  return (
    <Card className="mt-4">
      <div className="text-sm font-medium text-zinc-900">{t.my_live_sharing_title}</div>
      <div className="mt-3 flex flex-col gap-3">
        {rows.map(({ key, label }) => {
          const enabled = current[key];
          return (
            <div key={key} className="flex items-center justify-between gap-3">
              <div className="min-w-0 text-sm text-zinc-900">{label}</div>
              <Switch
                checked={enabled}
                label={label}
                disabled={isLoading || saving != null}
                onToggle={() => onToggle(key)}
              />
            </div>
          );
        })}
      </div>
    </Card>
  );
}
