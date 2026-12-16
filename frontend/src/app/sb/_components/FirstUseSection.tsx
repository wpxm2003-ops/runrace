"use client";

import { useState } from "react";
import type { User } from "firebase/auth";
import { getAdminFirstUse, type FirstUseRate, type FirstUseTiming } from "@/lib/api/adminFirstUse";
import type { FirstUseKind } from "@/lib/firstUseEvents";
import { useAdminLoad } from "./useAdminLoad";

const serverSteps = {
  SIGNED_UP: "가입 완료",
  GPS_STARTED: "GPS 실제 시작",
  WORKOUT_SAVED: "첫 직접 운동 저장",
  GPS_ZERO_SAVED: "GPS 0m 저장",
  GPS_SHORT_SAVED: "GPS 미달 저장",
  GPS_VALID: "유효 GPS 저장",
  INDOOR_SAVED: "실내 미달 저장",
  INDOOR_VALID: "유효 실내 저장",
  RACE_JOINED: "레이스 참가",
  SECOND_GPS_VALID: "다른 날 두 번째 유효 GPS",
  NEXT_DAY_VISIT: "가입 다음 날 방문",
  MISSION_GPS_STARTED: "미션 선택 당일 GPS 실제 시작",
  MISSION_WORKOUT_SAVED: "미션 선택 당일 운동 저장",
  MISSION_NEXT_DAY_WORKOUT: "미션 당일 저장 뒤 다음 날 운동 저장",
};

type ButtonKind = Extract<FirstUseKind, `${string}_TAP`>;
const clientSteps: Record<Exclude<FirstUseKind, ButtonKind>, string> = {
  HOME_VIEW: "첫 화면 노출",
  ONBOARDING_VIEW: "온보딩 노출",
  ONBOARDING_COMPLETE: "온보딩 완료",
  INDOOR_VIEW: "실내 화면 진입",
  LOCATION_GRANTED: "위치 허용",
  LOCATION_DENIED: "위치 거부",
  LOCATION_UNAVAILABLE: "위치 권한 확인 불가",
  GPS_FIX_READY: "GPS 신호 확보",
  GPS_FIX_TIMEOUT: "GPS 신호 대기 초과",
  GPS_FIX_UNAVAILABLE: "GPS 신호 오류",
  ZERO_RETRY_STARTED: "0m 안내 뒤 GPS 재시작 확인",
  RESERVATION_SAVED: "러닝 예약 저장 완료",
};

const buttonLabels: Record<ButtonKind, string> = {
  MISSION_START_TAP: "미션 · 시작 선택",
  INDOOR_SAVE_TAP: "실내 · 저장 선택",
  SHORT_RETRY_TAP: "짧은 운동 · GPS 재시도",
  SHORT_INDOOR_TAP: "짧은 운동 · 실내 선택",
  HOME_GPS_TAP: "홈 · GPS 운동",
  HOME_INDOOR_TAP: "홈 · 실내 운동",
  HOME_RACE_TAP: "홈 · 레이스",
  ONBOARDING_NEXT_TAP: "온보딩 · 다음",
  ONBOARDING_SKIP_TAP: "온보딩 · 건너뛰기",
  ONBOARDING_GPS_TAP: "온보딩 · GPS 운동",
  ONBOARDING_INDOOR_TAP: "온보딩 · 실내 운동",
  ONBOARDING_RACE_TAP: "온보딩 · 레이스",
  LOGIN_GOOGLE_TAP: "로그인 · Google",
  LOGIN_KAKAO_TAP: "로그인 · 카카오",
  LOGIN_RETRY_TAP: "로그인 · 다시 시도",
  GPS_START_TAP: "GPS · 시작 버튼",
  LOCATION_RETRY_TAP: "위치 · 다시 시도",
  LOCATION_SETTINGS_TAP: "위치 · 설정 열기",
  INDOOR_FALLBACK_TAP: "GPS · 실내 운동으로 이동",
  ZERO_KEEP_TAP: "0m · 계속 기록",
  ZERO_DISCARD_TAP: "0m · 기록 버리기",
  ZERO_SAVE_TAP: "0m · 저장 선택",
  ZERO_RETRY_TAP: "0m · GPS 다시 시작",
  ZERO_INDOOR_TAP: "0m · 실내 운동으로 이동",
  SHORT_KEEP_TAP: "짧은 운동 · 계속 기록",
  SHORT_DISCARD_TAP: "짧은 운동 · 기록 버리기",
  SHORT_SAVE_TAP: "짧은 운동 · 저장 선택",
  RESERVATION_OPEN_TAP: "예약 · 예약 열기",
  RESERVATION_SAVE_TAP: "예약 · 저장 선택",
  RACE_JOIN_TAP: "레이스 · 참가 버튼",
};

const lastLabels: Record<string, string> = { ...serverSteps, ...clientSteps, BUTTON_TAP: "버튼 선택" };
const periods = [{ days: 1, label: "오늘" }, { days: 7, label: "7일" }, { days: 30, label: "30일" }] as const;
const kst = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short",
});
const number = new Intl.NumberFormat("ko-KR");

function RateCard({ title, rate }: { title: string; rate: FirstUseRate }) {
  const { observed, eligible, waiting, uncovered } = rate;
  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-3">
      <h3 className="text-sm font-medium text-zinc-800">{title}</h3>
      {eligible > 0 ? (
        <p className="mt-1 text-lg font-semibold tabular-nums text-zinc-950">
          {number.format(observed)}/{number.format(eligible)}명
          <span className="ml-2 text-xs font-medium text-zinc-600">
            {eligible < 5 ? "소표본" : `${Math.round(100 * observed / eligible)}%`}
          </span>
        </p>
      ) : (
        <p className="mt-1 text-sm font-medium text-zinc-700">
          {waiting ? "관측 기간 진행 중" : uncovered ? "수집 범위 밖" : "관측 대상 없음"}
        </p>
      )}
      {(waiting > 0 || uncovered > 0) && (
        <p className="mt-1 text-xs text-zinc-600">
          {[waiting ? `관측 대기 ${number.format(waiting)}명` : "", uncovered ? `수집 범위 밖 ${number.format(uncovered)}명` : ""]
            .filter(Boolean).join(" · ")}
        </p>
      )}
    </div>
  );
}

function TimingCard({ title, value, unavailable }: { title: string; value: FirstUseTiming; unavailable?: string }) {
  const bands = [
    ["20초 이내", value.within20Seconds], ["20초 초과~2분", value.within2Minutes],
    ["2분 초과~10분", value.within10Minutes], ["10분 초과", value.over10Minutes],
  ] as const;
  const total = bands.reduce((sum, [, count]) => sum + count, 0);
  return (
    <div className="rounded-xl border border-zinc-200 px-3 py-3">
      <h3 className="text-sm font-medium text-zinc-800">{title}</h3>
      {total > 0 ? (
        <>
          <p className="mt-1 text-xs text-zinc-600">시간 관측 {number.format(total)}명</p>
          <dl className="mt-2 space-y-1 text-xs">
            {bands.map(([label, count]) => (
              <div key={label} className="flex justify-between gap-2"><dt>{label}</dt><dd>{number.format(count)}명</dd></div>
            ))}
          </dl>
        </>
      ) : <p className="mt-1 text-xs text-zinc-600">{unavailable ?? "시간 관측 없음"}</p>}
    </div>
  );
}

function CountRows({ rows }: { rows: [string, number][] }) {
  return (
    <dl className="mt-2 divide-y divide-zinc-100 text-sm">
      {rows.map(([label, count]) => (
        <div key={label} className="flex items-baseline justify-between gap-2 py-1.5">
          <dt>{label}</dt><dd className="shrink-0 tabular-nums">{number.format(count)}명</dd>
        </div>
      ))}
    </dl>
  );
}

export function FirstUseSection({ user }: { user: User }) {
  // Remount the loader when the authenticated account changes so stale aggregate data is discarded.
  return <FirstUseReport key={user.uid} user={user} />;
}

function FirstUseReport({ user }: { user: User }) {
  const [days, setDays] = useState<1 | 7 | 30>(7);
  const { data, failed } = useAdminLoad(getAdminFirstUse, user);
  const period = data?.periods.find((row) => row.days === days);
  const clientStatus = !data?.clientCollectionFrom
    ? "화면·버튼 수집 미설정"
    : `화면·버튼 수집 기준 ${kst.format(new Date(data.clientCollectionFrom))} KST`;
  const noClient = !period?.clientWindowSignups
    ? "이 기간의 화면·버튼 수집 범위 없음"
    : "동의 후 전송된 화면·버튼 이벤트 없음";

  return (
    <section aria-labelledby="sb-first-use" className="mb-8 min-w-0 break-keep [overflow-wrap:anywhere] rounded-2xl border border-zinc-200 bg-white px-4 py-5 shadow-sm sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="sb-first-use" className="text-lg font-semibold text-zinc-950">신규 이용 전환</h2>
          <p className="mt-1 text-xs text-zinc-600">가입일 KST 기준 · 내부·시험 계정과 분석 거부 제외</p>
        </div>
        <div role="group" aria-label="신규 이용 가입 기간" className="flex flex-wrap gap-1 rounded-xl bg-zinc-100 p-1">
          {periods.map(({ days: value, label }) => (
            <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}
              className={`min-h-11 min-w-12 rounded-lg px-2 text-sm font-medium ${days === value ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-600"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {failed ? <p role="status" className="mt-4 text-sm text-red-700">신규 이용 지표를 불러오지 못했습니다.</p>
        : !data || !period ? <p role="status" className="mt-4 text-sm text-zinc-600">신규 이용 지표를 불러오는 중입니다.</p>
        : (
          <div className="mt-4 space-y-5">
            <div className="rounded-xl bg-zinc-950 p-3 text-white">
              <p className="text-sm font-medium">
                {period.from}부터 가입 {number.format(period.signups)}명
              </p>
              <p className="mt-1 text-xs text-zinc-200">{clientStatus}</p>
              <p className="mt-1 text-xs text-zinc-200">
                화면·버튼 수집 기준 이후 가입 {number.format(period.clientWindowSignups)}명 · 이벤트 관측 {number.format(period.clientObservedSignups)}명
              </p>
              <p className="mt-1 text-xs text-zinc-200">조회 {kst.format(new Date(data.asOf))} KST</p>
            </div>
            {!period.signups && <p role="status" className="text-sm text-zinc-600">선택한 기간에 집계할 신규 가입자가 없습니다.</p>}
            {period.signups > 0 && (
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(["GPS_STARTED", "WORKOUT_SAVED", "GPS_VALID", "INDOOR_VALID"] as const).map((stage) => (
                  <div key={stage} className="rounded-xl border border-zinc-200 px-3 py-3">
                    <dt className="text-xs text-zinc-700">{serverSteps[stage]}</dt>
                    <dd className="mt-1 text-lg font-semibold tabular-nums">
                      {number.format(period.stages[stage] ?? 0)}/{number.format(period.signups)}명
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <RateCard title="가입 다음 날 일일 방문" rate={period.nextDayVisit} />
              <RateCard title="가입 7일 내 다른 날 두 번째 GPS" rate={period.secondGpsInWeek} />
              <RateCard title="첫 0m 저장 후 24시간 내 GPS 재시작" rate={period.zeroRetry24h} />
              <RateCard title="첫 0m 저장 후 24시간 내 유효 GPS" rate={period.zeroToValid24h} />
            </div>
            <p className="text-xs text-zinc-600">
              비율은 관측 기간이 끝난 표본 5명부터 표시합니다. 일일 방문은 현지 날짜의 포그라운드 핑입니다.
              {data.visitFirstObservedAt ? ` 첫 방문 핑 관측 ${kst.format(new Date(data.visitFirstObservedAt))} KST.` : " 일일 방문 수집 시작을 확인할 수 없습니다."}
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <TimingCard title="첫 화면 → 첫 버튼" value={period.screenToButton} unavailable={!period.clientObservedSignups ? noClient : undefined} />
              <TimingCard title="가입 완료 → 첫 버튼" value={period.signupToButton} unavailable={!period.clientObservedSignups ? noClient : undefined} />
              <TimingCard title="가입 완료 → 첫 확인 행동" value={period.signupToAction} />
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <div>
                <h3 className="text-sm font-semibold">서버에서 확인된 단계</h3>
                <p className="mt-1 text-xs text-zinc-600">유효 GPS는 300m 이상과 양수 운동 시간 기준입니다. 실내는 양수 거리·시간 기준입니다.</p>
                <CountRows rows={Object.entries(serverSteps).map(([key, label]) => [label, period.stages[key] ?? 0])} />
              </div>
              <div>
                <h3 className="text-sm font-semibold">화면·권한·신호·예약</h3>
                {period.clientObservedSignups
                  ? <CountRows rows={Object.entries(clientSteps).map(([key, label]) => [label, period.stages[key] ?? 0])} />
                  : <p className="mt-2 text-sm text-zinc-600">{noClient}</p>}
              </div>
              <div>
                <h3 className="text-sm font-semibold">마지막으로 관측된 단계</h3>
                <p className="mt-1 text-xs text-zinc-600">계정당 마지막 관측 1건. 화면 이탈과 앱 종료 시각은 알 수 없습니다.</p>
                <CountRows rows={Object.entries(period.lastObserved).sort((a, b) => b[1] - a[1])
                  .map(([key, count]) => [lastLabels[key] ?? key, count])} />
              </div>
            </div>
            <div>
              <h3 className="text-sm font-semibold">실제 버튼별 선택</h3>
              {Object.keys(period.buttons).length ? (
                <dl className="mt-2 grid gap-x-5 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.entries(period.buttons).sort((a, b) => b[1].selections - a[1].selections || a[0].localeCompare(b[0]))
                    .map(([key, value]) => (
                      <div key={key} className="flex justify-between gap-2 border-b border-zinc-100 py-2 text-sm">
                        <dt>{buttonLabels[key as ButtonKind] ?? key}</dt>
                        <dd className="shrink-0 tabular-nums">{number.format(value.selections)}회 · {number.format(value.members)}명</dd>
                      </div>
                    ))}
                </dl>
              ) : <p className="mt-2 text-sm text-zinc-600">{period.clientObservedSignups ? "버튼 선택 관측 없음" : noClient}</p>}
            </div>
          </div>
        )}
    </section>
  );
}
