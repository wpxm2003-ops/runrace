"use client";

import { PageLayout } from "@/app/_components/PageLayout";
import { useConfirm } from "@/app/_components/ConfirmProvider";
import { Alert } from "@/app/_components/ui/Alert";
import { Badge } from "@/app/_components/ui/Badge";
import { Card } from "@/app/_components/ui/Card";
import { Skeleton } from "@/app/_components/ui/Skeleton";
import {
  deleteChallenge,
  firstErrorMessage,
  fetchErrorMessage,
  joinChallenge,
  leaveChallenge,
  invalidateChallengeLists,
  invalidateCrewRaces,
  isNotFoundError,
  nudgeMember,
  useChallengeDetail,
  useHeadToHead,
  mapErrorMessage,
  reportAndDisplay,
  removeChallengeFromCachedLists,
  clearChallengeDetailCache,
} from "@/lib/api";
import { useIndoorRunApprovals } from "@/app/challenges/_components/useIndoorRunApprovals";
import { track } from "@/lib/analytics";
import { triggerPushPrompt } from "@/lib/pushPrompt";
import { ChallengePhaseBadge } from "@/app/_components/ChallengePhaseBadge";
import { ImageLightbox } from "@/app/_components/ImageLightbox";
import { handleAuthFailure, redirectToLogin } from "@/lib/auth";
import { getAppUrl } from "@/lib/appUrl";
import { challengeEditHref, parseChallengeIdFromPath } from "@/lib/challengeRoute";
import { selectChallengeDetailForRender } from "@/lib/challengeDetailState";
import { clearChallengePreview, getChallengePreview } from "@/lib/challengePreview";
import { ChallengeMemberWorkouts } from "@/app/challenges/_components/ChallengeMemberWorkouts";
import { ChallengePrizes } from "@/app/challenges/_components/ChallengePrizes";
import {
  ChallengeLeaderboard,
  type HeadToHeadMap,
} from "@/app/challenges/_components/ChallengeLeaderboard";
import { PendingRunCard, RejectedRunCard } from "@/app/challenges/_components/IndoorRunCard";
import { Button } from "@/app/_components/ui/Button";
import { ShareButton } from "@/app/_components/ShareButton";
import { formatDateRange } from "@/lib/format";
import { useAuthUser } from "@/lib/useAuthUser";
import { nativeNavigate } from "@/lib/nativeNav";
import { useLocale } from "@/lib/i18n";
import { recordFirstUse } from "@/lib/firstUsePreferences";
import { useUnit } from "@/lib/UnitContext";
import { formatGoalDistance } from "@/lib/units";
import { useRouteId } from "@/lib/useRouteId";
import { getStoredAuthUid } from "@/lib/accessToken";
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ACTION_ICON_CLASS, ShareIcon } from "@/app/_components/ShareIcon";
import {
  captureRaceInviteFromLocation,
  clearRaceInvite,
  INVITE_PARAM,
  isDuelAwaitingOpponent,
  raceReturnPath,
  raceShareUrl,
  reportRaceInvite,
  type RaceInvite,
} from "@/lib/raceInvite";

/** 실내러닝 승인 대기·거부 카드 묶음의 공통 껍데기(제목 + 안내 + 카드 목록). */
function ApprovalSection({
  heading,
  notice,
  children,
}: {
  heading: string;
  notice: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="mt-6">
      <div className="text-base font-semibold">{heading}</div>
      <p className="mt-1 text-xs text-zinc-500">{notice}</p>
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </Card>
  );
}

/**
 * 주소의 초대(?inv=) 값을 부모에 알린다. 같은 레이스의 다른 초대 링크는 경로가 같아 id가 그대로라
 * 쿼리만 바뀐 이동을 따로 지켜본다. useSearchParams는 Suspense 안에 둬야 정적 export에서
 * 상세 화면 전체가 클라이언트 렌더로 밀리지 않는다(LocaleSearchObserver와 같은 방식).
 */
function InviteParamObserver({ onChange }: { onChange: (inv: string | null) => void }) {
  const inv = useSearchParams().get(INVITE_PARAM);
  useEffect(() => {
    onChange(inv);
  }, [inv, onChange]);
  return null;
}

export default function ChallengeDetailContent() {
  const { user, loading: authLoading, hint: authHint } = useAuthUser();
  const confirm = useConfirm();
  const { t, locale } = useLocale();
  const { unit } = useUnit();
  const [actionError, setActionError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [joining, setJoining] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [expandedImageUrl, setExpandedImageUrl] = useState<string | null>(null);
  const [nudgingId, setNudgingId] = useState<string | null>(null);
  const [nudgedIds, setNudgedIds] = useState<Set<string>>(() => new Set());
  const [notFoundId, setNotFoundId] = useState<number | null>(null);

  const id = useRouteId(parseChallengeIdFromPath);

  // 대결 초대 링크(?inv=)로 들어왔으면 초대를 보관한다(가입 경로·데려온 사람). 앱 안 화면 이동은
  // 페이지를 다시 읽지 않아 부팅 때 캡처로 잡히지 않으므로 상세 진입 때도 읽는다.
  // 같은 레이스에서 inv만 바뀐 이동(다른 사람 초대 링크)도 다시 읽어야 참가→로그인 복귀 주소에
  // 이전 초대자가 남지 않는다.
  const [invite, setInvite] = useState<RaceInvite | null>(null);
  const [inviteParam, setInviteParam] = useState<string | null>(null);
  useEffect(() => {
    if (id == null) return;
    const captured = captureRaceInviteFromLocation();
    setInvite(captured?.challengeId === id ? captured : null);
  }, [id, inviteParam]);

  // fetch는 즉시 시작해 auth와 병렬로 네트워크 응답을 받아 둔다.
  // 단, 직전 로그인 기록(hint)이 있으면 인증 완료 전까지 화면 표시를 보류한다.
  // → 익명 응답(버튼 없음)과 인증 응답(버튼 있음)이 순서대로 렌더되는 깜빡임 방지.
  // SPA 진입(목록 탭)에선 이미 auth가 끝나 있으므로 waitForAuth=false → 즉시 표시.
  // storedUid가 있으면 JWT로 즉시 인증 fetch 가능 → auth 완료 기다릴 필요 없음
  const waitForAuth = authLoading && authHint && !getStoredAuthUid();

  const {
    data: cachedDetail,
    isLoading,
    error: fetchError,
    mutate,
  } = useChallengeDetail(notFoundId === id ? null : id, user, true);

  const fetchedNotFound = id != null && isNotFoundError(fetchError);
  const { notFound, detail } = selectChallengeDetailForRender(
    id,
    notFoundId,
    fetchedNotFound,
    cachedDetail,
  );

  // 목록에서 막 탭한 레이스라면, 상세 응답 전에 목록 데이터로 헤더를 즉시 그려 체감 속도를 높인다.
  const preview = notFound || detail ? null : getChallengePreview(id);

  const { pendingApprovals, rejectedApprovals, votingId, onVote } = useIndoorRunApprovals({
    id,
    user,
    detail,
    mutateDetail: mutate,
    onError: setActionError,
  });

  // 참여자일 때 전적 조회 — 진행중/예정/종료 모두 표시(라이벌만 반환).
  const { data: headToHeadRows } = useHeadToHead(
    id,
    user ?? null,
    Boolean(detail?.isMember),
  );
  const headToHead = useMemo<HeadToHeadMap | undefined>(() => {
    if (!headToHeadRows) return undefined;
    const map: HeadToHeadMap = new Map();
    for (const r of headToHeadRows) {
      map.set(r.opponentUserId, { wins: r.wins, losses: r.losses });
    }
    return map;
  }, [headToHeadRows]);

  // 로그인 상태로 초대 링크를 열었으면 바로 보고한다(가입 직후 이 화면으로 돌아온 경우 등).
  // 자기 링크를 연 것이면 보내지 않고 버린다(서버도 거른다).
  const viewerId = detail?.currentUserId ?? null;
  const selfInvite = invite != null && viewerId != null && viewerId.toLowerCase() === invite.inviterId;
  useEffect(() => {
    if (!user || !invite || !viewerId) return;
    if (selfInvite) {
      clearRaceInvite();
      return;
    }
    void reportRaceInvite(user);
  }, [user, invite, viewerId, selfInvite]);

  const inviter = useMemo(() => {
    if (!invite || selfInvite || !detail) return null;
    return detail.members.find((m) => m.userId.toLowerCase() === invite.inviterId) ?? null;
  }, [invite, selfInvite, detail]);
  const error = notFound
    ? t.detail_not_found
    : firstErrorMessage(actionError, fetchErrorMessage(fetchError, t.detail_not_found));

  useEffect(() => {
    if (id == null || !fetchedNotFound || notFoundId === id) return;
    setNotFoundId(id);
  }, [fetchedNotFound, id, notFoundId]);

  useEffect(() => {
    if (id == null || notFoundId !== id) return;
    setMenuOpen(false);
    setExpandedImageUrl(null);
    clearChallengePreview(id);
    void removeChallengeFromCachedLists(id);
    // SWR은 404여도 이전 성공 데이터를 유지한다 — 비우지 않으면 삭제된 레이스의
    // 상세와 관리 버튼이 계속 렌더된다.
    void clearChallengeDetailCache(id);
  }, [id, notFoundId]);

  // 액션 피드백(콕 찌르기·참여/탈퇴 등) 에러는 5초 뒤 자동으로 지운다. 로드 실패(fetchError)는 유지.
  useEffect(() => {
    if (!actionError) return;
    const timer = setTimeout(() => setActionError(null), 5000);
    return () => clearTimeout(timer);
  }, [actionError]);

  const onEditClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!user) { e.preventDefault(); redirectToLogin(id ? challengeEditHref(id) : undefined); }
    },
    [user, id],
  );

  const onDelete = useCallback(async () => {
    if (!user || !detail || !id) { redirectToLogin(id ? `/challenges/${id}` : undefined); return; }
    const ok = await confirm({ title: t.detail_delete_title, message: t.detail_delete_message, confirmLabel: t.delete, cancelLabel: t.cancel, destructive: true });
    if (!ok) return;
    setActionError(null);
    try {
      await deleteChallenge(id, user, `/challenges/${id}`);
      invalidateChallengeLists();
      if (detail.crewName) invalidateCrewRaces(user.uid);
      toast.success(t.toast_race_deleted);
      nativeNavigate(detail.crewName ? "/crew" : "/challenges", { replace: true });
    } catch (e) {
      if (!handleAuthFailure(e, `/challenges/${id}`)) setActionError(reportAndDisplay(e));
    }
  }, [user, detail, id, confirm, t]);

  async function onJoin() {
    recordFirstUse("RACE_JOIN_TAP");
    const { search, hash } = window.location;
    const returnPath = id == null ? undefined : raceReturnPath(id, invite?.inviterId, search, hash);
    if (!user || !id) { redirectToLogin(returnPath); return; }
    setJoining(true);
    setActionError(null);
    try {
      await joinChallenge(id, user, returnPath);
      invalidateChallengeLists();
      void track("race_joined", {
        challengeId: id,
        crew: !!detail?.crewName,
        goal_km: detail?.goalKm ?? 0,
        invited: inviter != null,
      });
      toast.success(t.toast_race_joined);
      triggerPushPrompt("race_joined");
      await mutate();
    } catch (e) {
      if (!handleAuthFailure(e, returnPath)) {
        setActionError(mapErrorMessage(
          e,
          [
            { codes: ["not_crew_member"], message: t.crew_err_not_crew_member },
            { codes: ["room_full"], message: t.race_err_room_full },
            { codes: ["already_member"], message: t.race_err_already_member },
            { codes: ["ended"], message: t.race_err_ended },
            { codes: ["already_started"], message: t.race_err_already_started },
          ],
          () => reportAndDisplay(e),
        ));
      }
    } finally {
      setJoining(false);
    }
  }

  async function onLeave() {
    if (!user || !id || !detail) { redirectToLogin(`/challenges/${id}`); return; }
    const ok = await confirm({
      title: t.detail_leave_title,
      message: t.detail_leave_message,
      confirmLabel: t.detail_leave,
      cancelLabel: t.cancel,
      destructive: true,
    });
    if (!ok) return;
    setLeaving(true);
    setActionError(null);
    try {
      await leaveChallenge(id, user, `/challenges/${id}`);
      invalidateChallengeLists();
      toast.success(t.toast_race_left);
      await mutate();
    } catch (e) {
      if (!handleAuthFailure(e, `/challenges/${id}`)) {
        setActionError(mapErrorMessage(
          e,
          [
            { codes: ["owner_cannot_leave"], message: t.race_err_owner_cannot_leave },
            { codes: ["ended"], message: t.race_err_ended },
          ],
          () => reportAndDisplay(e),
        ));
      }
    } finally {
      setLeaving(false);
    }
  }



  const onNudge = useCallback(
    async (targetUserId: string, variant: number) => {
      if (!user || id == null) return;
      setNudgingId(targetUserId);
      setActionError(null);
      try {
        await nudgeMember(id, targetUserId, variant, user);
        setNudgedIds((prev) => new Set(prev).add(targetUserId));
        toast.success(t.nudge_sent(t.nudge_presets[variant]));
      } catch (e) {
        if (String(e).includes("nudge_daily_limit")) {
          setNudgedIds((prev) => new Set(prev).add(targetUserId));
          toast.error(t.nudge_already_sent);
        } else if (!handleAuthFailure(e, `/challenges/${id}`)) {
          setActionError(reportAndDisplay(e));
        }
      } finally {
        setNudgingId(null);
      }
    },
    [user, id, t],
  );

  // 로그인했으면 링크에 보낸 사람을 붙여 대결 초대 링크로 만든다(받은 사람이 가입하면 기록).
  const onShare = useCallback(async () => {
    if (!detail || id == null) return;
    const { shareLink } = await import("@/lib/shareCard");
    const text = `🏃 ${formatGoalDistance(detail.goalKm, unit)} · 👥 ${t.home_people_count(detail.memberCount)}`;
    if (detail.currentUserId) void track("race_invite_shared", { challengeId: id, placement: "header" });
    return shareLink(raceShareUrl(getAppUrl(), id, detail.currentUserId, locale), detail.title, text);
  }, [detail, id, unit, locale, t]);

  const onDuelInvite = useCallback(async () => {
    if (!detail || id == null) return;
    const { shareLink } = await import("@/lib/shareCard");
    const text = t.duel_invite_share_text(detail.title, formatGoalDistance(detail.goalKm, unit));
    void track("race_invite_shared", { challengeId: id, placement: "duel_card" });
    const result = await shareLink(raceShareUrl(getAppUrl(), id, detail.currentUserId, locale), detail.title, text);
    // 버튼 문구를 그대로 두는 큰 버튼이라, 공유 시트가 없는 PC 웹의 링크 복사는 토스트로 알린다.
    if (result === "copied") toast.success(t.share_copied);
    return result;
  }, [detail, id, unit, locale, t]);

  const pageActions = useMemo(
    () => (
      <div className="flex items-center gap-1.5">
        {detail && id != null ? (
          <ShareButton onShare={onShare} className={ACTION_ICON_CLASS} ariaLabel={t.share_btn}>
            <ShareIcon />
          </ShareButton>
        ) : null}
        {detail?.showManage ? (
          <div className="relative">
            <button type="button" onClick={() => setMenuOpen((v) => !v)}
              className="h-9 w-9 rounded-xl border border-zinc-200 bg-white text-lg leading-none" aria-label={t.detail_menu_label}>
              ⋯
            </button>
            {menuOpen ? (
              <div className="absolute right-0 z-10 mt-1 w-36 rounded-xl border border-zinc-200 bg-white py-1 shadow-lg">
                <a href={id ? challengeEditHref(id) : "#"} onClick={onEditClick} className="block px-4 py-2 text-sm hover:bg-zinc-50">{t.detail_edit}</a>
                <button type="button" onClick={() => { setMenuOpen(false); onDelete(); }} className="block w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-zinc-50">{t.detail_delete}</button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    ),
    [detail, menuOpen, id, onShare, t, onEditClick, onDelete],
  );

  return (
    <PageLayout
      title={t.detail_title}
      actions={pageActions}
    >
      <Suspense fallback={null}>
        <InviteParamObserver onChange={setInviteParam} />
      </Suspense>
      {error ? <Alert className="mb-4 whitespace-pre-line">{error}</Alert> : null}

      {notFound ? null : isLoading || waitForAuth || !detail ? (
        preview ? (
          // 목록에서 넘어온 미리보기로 헤더를 즉시 표시 + 순위표는 스켈레톤
          <>
            <Card>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 break-words text-base font-semibold">{preview.title}</div>
                <ChallengePhaseBadge
                  startAt={preview.startAt}
                  endAt={preview.endAt}
                  apiPhase={preview.phase}
                />
              </div>
              <div className="mt-2 text-sm text-zinc-600">
                {t.races_goal_members(formatGoalDistance(preview.goalKm, unit), preview.memberCount)}
              </div>
              <div className="mt-1 text-xs text-zinc-500">
                {formatDateRange(preview.startAt, preview.endAt, locale)}
              </div>
            </Card>
            <Card className="mt-4">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="mt-3 h-4 w-full" />
              <Skeleton className="mt-2 h-4 w-5/6" />
            </Card>
          </>
        ) : (
          // 첫 로드 스켈레톤 (미리보기도 캐시 데이터도 없을 때 · 인증 복원 대기 포함)
          <Card>
            <Skeleton className="h-6 w-48" />
            <Skeleton className="mt-3 h-4 w-32" />
            <Skeleton className="mt-2 h-3 w-40" />
          </Card>
        )
      ) : (
        <>
          <Card>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 break-words text-base font-semibold">{detail.title}</div>
              <ChallengePhaseBadge
                startAt={detail.startAt}
                endAt={detail.endAt}
                phase={
                  detail.hasEnded
                    ? "ended"
                    : detail.hasStarted
                      ? "in_progress"
                      : "scheduled"
                }
              />
            </div>
            {detail.crewName ? (
              <div className="mt-1.5">
                <Badge tone="emerald">{t.detail_crew_badge(detail.crewName)}</Badge>
              </div>
            ) : null}
            <div className="mt-2 text-sm text-zinc-600">
              {t.detail_goal_members(formatGoalDistance(detail.goalKm, unit), detail.memberCount, detail.maxMembers)}
            </div>
            <div className="mt-1 text-xs text-zinc-500">
              {formatDateRange(detail.startAt, detail.endAt, locale)}
            </div>
            {detail.liveRunnerCount > 0 ? (
              <div className="mt-1.5 text-xs font-medium text-emerald-600">
                🏃 {t.live_runner_count(detail.liveRunnerCount)}
              </div>
            ) : null}
            {detail.stake ? (
              <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                🎁 {t.detail_stake_label}: {detail.stake}
              </div>
            ) : null}
            <ChallengePrizes
              challengeId={detail.id}
              user={user}
              hasEnded={detail.hasEnded}
              myRank={
                detail.hasEnded && detail.currentUserId
                  ? (detail.members.find((m) => m.userId === detail.currentUserId)?.finalRank ?? null)
                  : null
              }
            />
            {detail.isMember ? (
              <p className="mt-3 text-xs leading-relaxed text-zinc-600">{t.detail_gps_scoring}</p>
            ) : null}
          </Card>

          {detail.isMember &&
          !detail.hasStarted &&
          isDuelAwaitingOpponent({
            maxMembers: detail.maxMembers,
            startAt: detail.startAt,
            crew: !!detail.crewName,
            memberCount: detail.memberCount,
          }) ? (
            <Card className="mt-4">
              <div className="text-base font-semibold">{t.duel_invite_title}</div>
              <p className="mt-1 text-sm text-zinc-600">{t.duel_invite_desc}</p>
              <ShareButton onShare={onDuelInvite} variant="primary" className="mt-3 h-12 w-full">
                {t.duel_invite_btn}
              </ShareButton>
            </Card>
          ) : null}

          <ChallengeLeaderboard
            members={detail.members}
            goalKm={detail.goalKm}
            hasStarted={detail.hasStarted}
            hasEnded={detail.hasEnded}
            myUserId={detail.currentUserId}
            pacer={detail.pacer ?? null}
            headToHead={headToHead}
            onNudge={
              detail.isMember && detail.hasStarted && !detail.hasEnded ? onNudge : undefined
            }
            nudgingId={nudgingId}
            nudgedIds={nudgedIds}
          />



          {id != null && detail.hasStarted ? (
            <ChallengeMemberWorkouts challengeId={id} />
          ) : null}

          {/* 실내러닝 승인 대기건 */}
          {detail.isMember && detail.hasStarted && pendingApprovals.length > 0 ? (
            <ApprovalSection
              heading={t.pending_approvals_heading}
              notice={`${t.pending_approvals_notice} ${t.pending_approvals_reject_notice}`}
            >
              {pendingApprovals.map((item) => (
                <PendingRunCard
                  key={item.challengeWorkoutId}
                  item={item}
                  votingId={votingId}
                  onVote={onVote}
                  onExpandImage={setExpandedImageUrl}
                />
              ))}
            </ApprovalSection>
          ) : null}

          {/* 거부된 실내러닝 */}
          {detail.isMember && detail.hasStarted && rejectedApprovals.length > 0 ? (
            <ApprovalSection
              heading={t.rejected_approvals_heading}
              notice={t.rejected_approval_notice}
            >
              {rejectedApprovals.map((item) => (
                <RejectedRunCard
                  key={item.challengeWorkoutId}
                  item={item}
                  onExpandImage={setExpandedImageUrl}
                />
              ))}
            </ApprovalSection>
          ) : null}

          {invite && !selfInvite && detail.canJoin ? (
            <div className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-emerald-900">
              <div className="text-sm font-semibold">
                🏁 {t.invite_banner_title(inviter?.nickname ?? null)}
              </div>
              <p className="mt-0.5 text-xs">
                {user ? t.invite_banner_member_hint : t.invite_banner_guest_hint}
              </p>
            </div>
          ) : null}

          {detail.canJoin || detail.canLeave ? (
            <div className="mt-4">
              {detail.canJoin ? (
                <Button
                  variant="primary"
                  disabled={joining}
                  onClick={onJoin}
                  className="h-12 w-full"
                >
                  {joining ? t.detail_joining : t.detail_join}
                </Button>
              ) : (
                <button
                  type="button"
                  disabled={leaving}
                  onClick={onLeave}
                  className="h-12 w-full rounded-xl border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50 disabled:opacity-50"
                >
                  {leaving ? t.detail_leaving : t.detail_leave}
                </button>
              )}
            </div>
          ) : null}

        </>
      )}
      {!notFound && expandedImageUrl ? (
        <ImageLightbox
          imageUrls={[expandedImageUrl]}
          alt={t.indoor_field_image}
          onClose={() => setExpandedImageUrl(null)}
        />
      ) : null}
    </PageLayout>
  );
}
