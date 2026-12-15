import { useLocale } from "@/lib/i18n";
import type { TrainingPlanStatus } from "@/lib/api/trainingHooks";

export function NsmPlanLookupNotice({
  status,
  retry,
  workout = false,
}: {
  status: TrainingPlanStatus;
  retry: () => void;
  workout?: boolean;
}) {
  const { t } = useLocale();
  if (status === "ready") return null;
  const loading = status === "loading";
  const message = loading
    ? (workout ? t.nsm_guide_plan_loading : t.nsm_plan_loading)
    : status === "timeout" ? t.nsm_plan_timeout
      : status === "auth" ? t.nsm_plan_auth
        : (workout ? t.nsm_guide_plan_unavailable : t.nsm_plan_unavailable);

  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 text-xs text-zinc-600">
      <p role="status">
        {message} {workout && (status === "timeout" || status === "auth") ? t.nsm_plan_gps_available : null}
      </p>
      {!loading ? (
        <button type="button" onClick={retry} className="min-h-11 font-semibold text-zinc-800 underline">
          {t.retry}
        </button>
      ) : null}
    </div>
  );
}
