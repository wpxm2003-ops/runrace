"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { getAdminAcquisition, type AdminAcquisition } from "@/lib/api";
import {
  acquisitionChannelLabel,
  acquisitionMediumLabel,
  firstWorkoutRateLabel,
} from "@/lib/adminAcquisition";

/**
 * 가입 경로 표 — 경로별 가입 수와 가입 7일 안 첫 운동 수.
 * 대시보드 목록과 다른 엔드포인트라 따로 불러오고, 실패해도 다른 카드는 그대로 둔다.
 */
export function AcquisitionSection({ user }: { user: User }) {
  const [data, setData] = useState<AdminAcquisition | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getAdminAcquisition(user)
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

  return (
    <section className="mb-8 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-zinc-100 px-5 py-4">
        <div>
          <h2 className="font-semibold text-zinc-900">가입 경로</h2>
          <p className="mt-1 text-xs text-zinc-400">가입 경로 수집 이후 가입자 · 탈퇴 회원 포함 · 운영자 제외</p>
        </div>
        {data ? (
          <div className="text-right">
            <p className="text-xs text-zinc-500">수집 이후 가입</p>
            <p className="text-2xl font-bold tabular-nums text-zinc-950">{data.totalSignups}명</p>
          </div>
        ) : null}
      </div>

      {failed ? (
        <div className="px-5 py-8 text-sm text-red-600">가입 경로를 불러오지 못했습니다.</div>
      ) : !data ? (
        <div className="px-5 py-8 text-sm text-zinc-400">가입 경로를 집계하는 중...</div>
      ) : (
        <div className="space-y-4 px-5 py-5">
          {data.rows.length === 0 ? (
            <div className="rounded-xl bg-zinc-50 px-4 py-8 text-center text-sm text-zinc-400">
              아직 수집 이후 가입자가 없습니다.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="bg-zinc-50 text-xs font-medium text-zinc-500">
                  <tr>
                    <th className="px-3 py-2.5">경로</th>
                    <th className="px-3 py-2.5">매체</th>
                    <th className="px-3 py-2.5">가입</th>
                    <th className="px-3 py-2.5">7일 안 첫 운동</th>
                    <th className="px-3 py-2.5">비율 (7일 지난 가입자)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {data.rows.map((row) => {
                    const rate = firstWorkoutRateLabel(row);
                    return (
                      <tr key={`${row.kind}|${row.source ?? ""}|${row.medium ?? ""}`} className="hover:bg-zinc-50">
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium text-zinc-900">
                          {acquisitionChannelLabel(row)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-zinc-600">{acquisitionMediumLabel(row)}</td>
                        <td className="px-3 py-2.5 tabular-nums text-zinc-700">{row.signups}명</td>
                        <td className="px-3 py-2.5 tabular-nums text-zinc-700">{row.firstWorkout7d}명</td>
                        <td
                          className={`whitespace-nowrap px-3 py-2.5 tabular-nums ${rate ? "text-zinc-800" : "text-zinc-300"}`}
                          title={rate ? undefined : "가입 후 7일이 지난 가입자가 아직 없음"}
                        >
                          {rate ?? "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <ul className="list-disc space-y-1 rounded-xl bg-zinc-50 py-3 pl-8 pr-4 text-xs leading-5 text-zinc-500">
            <li>
              <b className="text-zinc-700">경로</b>: 첫 방문 주소의 utm_source(앱 내부 링크 출처 포함) → 없으면 바깥
              사이트 도메인(링크 유입) → 둘 다 없으면 직접 유입. 매체는 utm_medium.
            </li>
            <li>
              <b className="text-zinc-700">기록 없음</b>: 가입 뒤 경로 보고가 오지 않은 가입자(전송 실패, 배포 전
              클라이언트 등). Play 스토어에서 설치해 앱으로 바로 가입하면 직접 유입으로 잡힌다.
            </li>
            <li>
              <b className="text-zinc-700">7일 안 첫 운동</b>: 가입 시각부터 7×24시간 안에 시작한 운동 기록이 있는 가입자 수
              (아직 7일이 안 지난 사람도 이미 달렸으면 센다). 비율은 7일이 지나 판정이 끝난 가입자만으로 낸다.
            </li>
          </ul>
        </div>
      )}
    </section>
  );
}
