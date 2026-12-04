"use client";

import { useCallback, useEffect, useState } from "react";
import {
  checkHealthConnectPermissions,
  getHealthConnectStatus,
  isHealthConnectPlatform,
  type HealthConnectPermissions,
  type HealthConnectStatus,
} from "@/lib/healthConnect";

export type HealthConnectState = {
  /** null = 아직 확인 중. */
  status: HealthConnectStatus | null;
  permissions: HealthConnectPermissions | null;
  /** 운동·거리 읽기가 모두 허용돼 가져오기를 할 수 있는지. */
  canRead: boolean;
  refresh: () => Promise<void>;
};

/**
 * Health Connect 상태·권한. 사용자가 Health Connect 설정이나 Play 스토어에 다녀오면 상태가 바뀌므로
 * 화면이 다시 보일 때(visibilitychange) 다시 확인한다.
 */
export function useHealthConnectState(): HealthConnectState {
  const [status, setStatus] = useState<HealthConnectStatus | null>(
    isHealthConnectPlatform() ? null : "web",
  );
  const [permissions, setPermissions] = useState<HealthConnectPermissions | null>(null);

  const refresh = useCallback(async () => {
    const next = await getHealthConnectStatus();
    setStatus(next);
    setPermissions(next === "available" ? await checkHealthConnectPermissions() : null);
  }, []);

  useEffect(() => {
    if (!isHealthConnectPlatform()) return;
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  return {
    status,
    permissions,
    canRead: status === "available" && !!permissions?.exercise && !!permissions?.distance,
    refresh,
  };
}
