"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import {
  invalidateChallengeWorkouts,
  reportAndDisplay,
  usePendingApprovals,
  useRejectedApprovals,
  voteIndoorRun,
} from "@/lib/api";
import type { ApprovalKey } from "@/lib/api/challengeHooks";
import type { ChallengeDetail, PendingApproval, RejectedApproval } from "@/lib/api/types";
import { currentAuthGeneration, isLoggingOut } from "@/lib/accessToken";
import { appMutate } from "@/lib/swrMutate";
import { handleAuthFailure } from "@/lib/auth";

/** 투표를 시작할 때 잡아 두는 문맥 — 늦게 온 성공·실패는 이 문맥이 아직 현재일 때만 반영한다. */
type VoteContext = {
  uid: string;
  raceId: number | null;
  generation: number;
  pendingKey: ApprovalKey | null;
  rejectedKey: ApprovalKey | null;
  // 키가 같아도 A→B→A로 돌아오면 다른 방문이다. 활성화 세대로 같은 방문인지 가린다.
  pendingActivation: number;
  rejectedActivation: number;
  pendingConfirmed: boolean;
  rejectedConfirmed: boolean;
};

function sameKey(a: ApprovalKey | null, b: ApprovalKey | null): boolean {
  return a === b || (a != null && b != null && a.every((part, i) => part === b[i]));
}

/**
 * 실내러닝·가져온 기록 승인 대기·반려 목록 + 투표 처리.
 *
 * 투표를 시작할 때 uid·레이스·인증 세대·두 SWR 키와 그 활성화 세대를 캡처한다. 낙관적 반영과 실패 롤백은
 * 그 캡처한 키에만(appMutate) 쓰고, 그 키가 서버 확인을 마친 경우에만 쓴다. 늦게 온 실패의 롤백·오류 표시는 캡처한
 * 문맥이 아직 현재(마운트 중, 같은 uid·레이스·키·활성화·인증 세대, 로그아웃 중 아님)일 때만 반영한다. 투표가 성공하면
 * 같은 uid·레이스·키·인증 세대인 한(재방문이어도) 캡처한 키를 서버에서 다시 받는다(확인 전이던 키도 — 데이터를
 * 밀어 넣지 않고 재조회만).
 */
export function useIndoorRunApprovals({
  id,
  user,
  detail,
  mutateDetail,
  onError,
}: {
  id: number | null;
  user: User | null;
  detail: ChallengeDetail | undefined;
  mutateDetail: () => Promise<unknown>;
  onError: (message: string) => void;
}) {
  // 레이스 참여 중이고 시작된 경우에만 조회(SWR 캐시·중복요청 방지)
  const approvalsEnabled = !!(detail?.isMember && detail?.hasStarted);
  const pending = usePendingApprovals(id, user, approvalsEnabled);
  const rejected = useRejectedApprovals(id, user, approvalsEnabled);
  const pendingApprovals = pending.data ?? [];
  const rejectedApprovals = rejected.data ?? [];

  // 늦게 온 콜백이 "지금"을 비교할 수 있게 매 렌더의 현재 값을 담아 둔다.
  const current = {
    uid: user?.uid ?? null,
    raceId: id,
    pendingKey: pending.key,
    rejectedKey: rejected.key,
    pendingActivation: pending.activation,
    rejectedActivation: rejected.activation,
  };
  const currentRef = useRef(current);
  currentRef.current = current;

  // 언마운트 뒤에는 currentRef가 마지막 값에 멈춰 있어 비교가 통과한다. 다시 마운트된 화면의 활성화 세대는
  // 1부터 다시 세므로 세대 비교로도 못 가린다 — 떠난 화면의 늦은 콜백은 아예 쓰지 않는다.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [votingId, setVotingId] = useState<number | null>(null);

  const myNickname = useMemo(() => {
    if (!detail?.currentUserId) return null;
    const nickname = detail.members.find((m) => m.userId === detail.currentUserId)?.nickname;
    return nickname?.trim() ? nickname : null;
  }, [detail]);

  /**
   * 같은 계정·인증 세대·레이스·키인지(로그아웃 중 아님). 성공 뒤 재조회는 캐시에 쓰지 않고 다시 받기만 하므로
   * 이것만 본다 — 재방문(새 활성화)·재마운트에서도 그 방문의 카드를 투표 반영 상태로 맞추는 유일한 경로다.
   */
  function isSameView(ctx: VoteContext): boolean {
    const now = currentRef.current;
    return (
      !isLoggingOut()
      && ctx.generation === currentAuthGeneration()
      && now.uid === ctx.uid
      && now.raceId === ctx.raceId
      && sameKey(now.pendingKey, ctx.pendingKey)
      && sameKey(now.rejectedKey, ctx.rejectedKey)
    );
  }

  /** 데이터를 쓰는 길(실패 롤백·오류 표시)은 투표를 시작한 그 방문(같은 활성화, 마운트 중)일 때만 연다. */
  function isStillCurrent(ctx: VoteContext): boolean {
    const now = currentRef.current;
    return (
      mountedRef.current
      && isSameView(ctx)
      && now.pendingActivation === ctx.pendingActivation
      && now.rejectedActivation === ctx.rejectedActivation
    );
  }

  /** 캡처한 키에만 쓴다. 서버 확인을 마친 키가 아니면 데이터를 넣지 않는다. */
  function writePending(ctx: VoteContext, data: PendingApproval[] | ((items?: PendingApproval[]) => PendingApproval[])) {
    if (!ctx.pendingKey || !ctx.pendingConfirmed) return;
    void appMutate(ctx.pendingKey, data, { revalidate: false });
  }

  function writeRejected(ctx: VoteContext, data: RejectedApproval[] | ((items?: RejectedApproval[]) => RejectedApproval[])) {
    if (!ctx.rejectedKey || !ctx.rejectedConfirmed) return;
    void appMutate(ctx.rejectedKey, data, { revalidate: false });
  }

  async function refreshApprovalViews(ctx: VoteContext) {
    await Promise.all([
      // 캡처한 키를 서버에서 다시 받는다(확인 전이던 키도 재조회는 한다).
      ctx.pendingKey ? appMutate(ctx.pendingKey) : undefined,
      ctx.rejectedKey ? appMutate(ctx.rejectedKey) : undefined,
      mutateDetail(),
      ctx.raceId != null ? invalidateChallengeWorkouts(ctx.raceId) : undefined,
    ]);
  }

  async function onVote(workoutId: number, approved: boolean) {
    if (!user) return;
    const ctx: VoteContext = {
      uid: user.uid,
      raceId: id,
      generation: currentAuthGeneration(),
      pendingKey: pending.key,
      rejectedKey: rejected.key,
      pendingActivation: pending.activation,
      rejectedActivation: rejected.activation,
      pendingConfirmed: pending.confirmed,
      rejectedConfirmed: rejected.confirmed,
    };
    setVotingId(workoutId);
    // 실패하면 이 카드만 되돌린다. 목록 전체를 투표 시작 시점으로 덮으면 그 사이 성공한 다른 투표까지
    // 화면에서 되돌아간다.
    const votedItem = pendingApprovals.find((item) => item.workoutId === workoutId);
    const votedIndex = pendingApprovals.findIndex((item) => item.workoutId === workoutId);
    const hadRejected = votedItem
      ? rejectedApprovals.some((r) => r.challengeWorkoutId === votedItem.challengeWorkoutId)
      : true;

    // 버튼 클릭 직후 카드 상태를 먼저 반영 (낙관적 업데이트, 재검증은 투표 성공 후)
    if (!approved) {
      writePending(ctx, (items = []) => items.filter((item) => item.workoutId !== workoutId));
      const rejectorNickname = myNickname;
      if (votedItem && rejectorNickname) {
        writeRejected(ctx, (items = []) => {
          if (items.some((r) => r.challengeWorkoutId === votedItem.challengeWorkoutId)) return items;
          return [
            {
              challengeWorkoutId: votedItem.challengeWorkoutId,
              workoutId: votedItem.workoutId,
              submitterNickname: votedItem.submitterNickname,
              distanceM: votedItem.distanceM,
              // 서버 반려 응답과 같은 모양: 가져온 기록은 운동 시간·시작 시각을 싣지 않는다.
              durationSec: votedItem.workoutType === "IMPORTED" ? null : votedItem.durationSec,
              imageUrl: votedItem.imageUrl,
              startedAt: votedItem.workoutType === "IMPORTED" ? null : votedItem.startedAt,
              rejectorNicknames: [rejectorNickname],
              workoutType: votedItem.workoutType,
              externalApp: votedItem.externalApp,
            },
            ...items,
          ];
        });
      }
    } else {
      writePending(ctx, (items = []) =>
        items
          .map((item) =>
            item.workoutId === workoutId
              ? {
                  ...item,
                  myVote: true,
                  approvedCount: Math.min(item.totalVoters, item.approvedCount + 1),
                }
              : item,
          )
          .filter((item) => !(item.workoutId === workoutId && item.approvedCount >= item.totalVoters)),
      );
    }

    try {
      await voteIndoorRun(workoutId, approved, user);
      if (isSameView(ctx)) await refreshApprovalViews(ctx);
    } catch (e) {
      // 계정·레이스·인증·방문이 바뀐 뒤 늦게 온 실패는 현재 화면에 쓰지 않는다.
      if (isStillCurrent(ctx)) {
        if (votedItem) {
          writePending(ctx, (items = []) => {
            const rest = items.filter((item) => item.workoutId !== workoutId);
            const at = Math.min(Math.max(votedIndex, 0), rest.length);
            return [...rest.slice(0, at), votedItem, ...rest.slice(at)];
          });
          if (!hadRejected) {
            writeRejected(ctx, (items = []) =>
              items.filter((r) => r.challengeWorkoutId !== votedItem.challengeWorkoutId),
            );
          }
        }
        if (!handleAuthFailure(e, ctx.raceId != null ? `/challenges/${ctx.raceId}` : undefined)) {
          onError(reportAndDisplay(e));
        }
        // 되돌린 뒤 서버 상태로 맞춘다(다른 구성원의 투표로 바뀌었을 수 있다).
        void refreshApprovalViews(ctx).catch(() => undefined);
      }
    } finally {
      setVotingId(null);
    }
  }

  return { pendingApprovals, rejectedApprovals, votingId, onVote };
}
