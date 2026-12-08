"use client";

import { PageLayout } from "@/app/_components/PageLayout";
import { ChallengeFormFields } from "@/app/challenges/_components/ChallengeFormFields";
import { useChallengeForm } from "@/app/challenges/_components/useChallengeForm";
import { useChallengeFormMessages } from "@/app/challenges/_components/useChallengeFormMessages";
import { PrizeAccordionSection } from "@/app/challenges/_components/PrizeAccordionSection";
import { PrizeEditorModal } from "@/app/challenges/_components/PrizeEditorModal";
import { PacerPicker } from "@/app/challenges/_components/PacerPicker";
import { NO_PACER } from "@/lib/pacer";
import {
  useChallengeDetail,
  updateChallenge,
  invalidateChallengeLists,
  toDisplayError,
  mapErrorMessage,
  reportAndDisplay,
} from "@/lib/api";
import { handleAuthFailure } from "@/lib/auth";
import { usePrizes, invalidatePrizes } from "@/lib/api/hooks";
import { savePrizes } from "@/lib/api/prizes";
import { challengeDetailHref, challengeEditHref, parseChallengeIdFromPath } from "@/lib/challengeRoute";
import { prizeMaxRank } from "@/lib/challengeForm";
import { toDateTimeInputValue } from "@/lib/format";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useLocale } from "@/lib/i18n";
import { useUnit } from "@/lib/UnitContext";
import { goalInputFromKm, goalKmFromInput } from "@/lib/units";
import { nativeNavigate } from "@/lib/nativeNav";
import { toast } from "sonner";
import { useRouteId } from "@/lib/useRouteId";
import type { PrizeAwardType, PrizeFormItem } from "@/lib/api/types";
import { useEffect, useRef, useState } from "react";

export default function ChallengeEditContent() {
  const id = useRouteId(parseChallengeIdFromPath);
  const { user } = useRequireAuth(id ? challengeEditHref(id) : undefined);
  const { t } = useLocale();
  const { unit } = useUnit();
  const [memberCount, setMemberCount] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const initializedIdRef = useRef<number | null>(null);

  // 경품
  const [stakeOpen, setStakeOpen] = useState(false);
  const [prizes, setPrizes] = useState<PrizeFormItem[]>([]);
  const [prizeAwardType, setPrizeAwardType] = useState<PrizeAwardType>("RANK");
  const [prizeOpen, setPrizeOpen] = useState(false);
  const [prizeModalOpen, setPrizeModalOpen] = useState(false);
  const [prizesModified, setPrizesModified] = useState(false);
  // 페이서 봇(초/km, 0=없음). 상세를 받은 뒤 기존 값으로 채운다.
  const [pacerPaceSec, setPacerPaceSec] = useState<number>(NO_PACER);
  const prizesInitializedRef = useRef(false);

  const { labels, hints, validationMsgs, validateOptions } =
    useChallengeFormMessages(memberCount);
  const form = useChallengeForm({ validationMsgs, validateOptions, hints });

  // 인증 복원 전에 익명 상세(showManage=false)를 받아 수정 화면이 상세로 튕기는 것을 막는다.
  const { data: detail, isLoading, error: fetchError } = useChallengeDetail(user ? id : null, user);
  const { data: prizeData } = usePrizes(id, user);

  const maxRank = prizeMaxRank(form.values.maxMembers);
  const stakeSelected = stakeOpen || !!form.values.stake;
  const prizeSelected = prizeOpen || prizes.length > 0;

  // 상세 데이터 최초 로드 시 폼 초기화
  useEffect(() => {
    if (!detail || !id || initializedIdRef.current === id) return;
    if (!detail.showManage) {
      nativeNavigate(challengeDetailHref(id), { replace: true });
      return;
    }
    initializedIdRef.current = id;
    setMemberCount(detail.memberCount);
    form.reset({
      title: detail.title,
      goalKm: goalInputFromKm(detail.goalKm, unit),
      maxMembers: String(detail.maxMembers),
      startAt: toDateTimeInputValue(detail.startAt),
      endAt: detail.endAt ? toDateTimeInputValue(detail.endAt) : "",
      stake: detail.stake ?? "",
    });
    setPacerPaceSec(detail.pacer?.paceSecPerKm ?? NO_PACER);
  }, [detail, id, unit, form]);

  // 기존 경품 한 번만 초기화
  useEffect(() => {
    if (!prizeData || prizesInitializedRef.current) return;
    prizesInitializedRef.current = true;
    const items: PrizeFormItem[] = prizeData.map((row) => ({
      rank: row.rank,
      name: row.name,
      imageKey: null,
      keepImage: row.hasImage,
      // 원본 등수를 기록해 두면 편집 중 순서가 바뀌어도 이미지를 정확히 보존한다.
      keepImageFromRank: row.hasImage ? row.rank : null,
    }));
    setPrizes(items);
    if (prizeData[0]?.awardType) setPrizeAwardType(prizeData[0].awardType);
    if (items.length > 0) setPrizeOpen(true);
  }, [prizeData]);

  // id 변경 시 초기화 상태 리셋
  useEffect(() => {
    initializedIdRef.current = null;
    setStakeOpen(false);
    prizesInitializedRef.current = false;
    setPrizesModified(false);
  }, [id]);

  const loaded = initializedIdRef.current === id && !!detail;
  const loadError = !id ? t.detail_no_id : toDisplayError(fetchError);

  async function onSubmit() {
    if (!user || !id || !loaded) return;
    form.clearFeedback();
    const validationError = form.validate();
    if (validationError) {
      form.setFormError(validationError);
      return;
    }
    setSubmitting(true);
    try {
      await updateChallenge(id, { ...form.getPayload(), pacerPaceSec }, user);
      if (prizesModified) {
        try {
          await savePrizes(id, prizes, prizeAwardType, user);
          invalidatePrizes(id);
        } catch {
          toast.error(t.prize_save_failed);
        }
      }
      invalidateChallengeLists();
      toast.success(t.toast_race_updated);
      nativeNavigate(challengeDetailHref(id), { replace: true });
    } catch (e) {
      if (!handleAuthFailure(e, challengeEditHref(id))) {
        form.setFormError(mapErrorMessage(
          e,
          [{ codes: ["already_started"], message: t.race_err_already_started }],
          () => reportAndDisplay(e),
        ));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const error = form.formError ?? loadError;
  const showLoading = isLoading && !detail;

  return (
    <PageLayout title={t.edit_title}>
      <ChallengeFormFields
        labels={labels}
        values={form.values}
        handlers={{
          onTitleChange: form.onTitleChange,
          onGoalKmChange: form.onGoalKmChange,
          onMaxMembersChange: form.onMaxMembersChange,
          onStartAtChange: form.onStartAtChange,
          onEndAtChange: form.onEndAtChange,
          onStakeChange: form.onStakeChange,
        }}
        formError={error}
        formHint={form.formHint}
        stakeDisabled={prizeSelected && !stakeSelected}
        stakeDisabledHint={t.reward_mutually_exclusive}
        onStakeOpenChange={setStakeOpen}
        extraSection={
          <>
            <PrizeAccordionSection
              prizes={prizes}
              awardType={prizeAwardType}
              maxRank={maxRank}
              open={prizeOpen}
              onToggle={() => setPrizeOpen((v) => !v)}
              onEdit={() => { if (user) setPrizeModalOpen(true); }}
              disabled={stakeSelected && !prizeSelected}
              disabledHint={t.reward_mutually_exclusive}
            />
            <PacerPicker
              value={pacerPaceSec}
              onChange={setPacerPaceSec}
              disabled={!loaded}
              race={{
                startAt: form.values.startAt,
                endAt: form.values.endAt,
                goalKm: goalKmFromInput(form.values.goalKm, unit),
              }}
            />
          </>
        }
        submitLabel={t.edit_btn}
        submitBusyLabel={t.edit_btn_busy}
        submitting={submitting}
        disabled={showLoading || !loaded || !!loadError}
        onSubmit={onSubmit}
      />

      {prizeModalOpen && user ? (
        <PrizeEditorModal
          prizes={prizes}
          awardType={prizeAwardType}
          maxRank={maxRank}
          user={user}
          challengeId={id ?? undefined}
          onSave={(items) => { setPrizes(items); setPrizesModified(true); }}
          onAwardTypeChange={(type) => { setPrizeAwardType(type); setPrizesModified(true); }}
          onClose={() => setPrizeModalOpen(false)}
        />
      ) : null}
    </PageLayout>
  );
}
