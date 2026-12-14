"use client";

import type { User } from "firebase/auth";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert } from "@/app/_components/ui/Alert";
import { BottomSheet } from "@/app/_components/ui/BottomSheet";
import { Button } from "@/app/_components/ui/Button";
import { SheetHeader } from "@/app/_components/ui/SheetHeader";
import { importWorkouts } from "@/lib/api";
import type { WorkoutImportConflictWith, WorkoutImportItem, WorkoutImportResponse } from "@/lib/api/types";
import { formatDateTimeMinute } from "@/lib/format";
import {
  IMPORT_BATCH_SIZE,
  addDismissed,
  appDisplayName,
  chunk,
  importKey,
  mergeImportResponses,
  setLastSyncedAt,
  withReplacement,
  type ImportRow,
} from "@/lib/healthConnectImport";
import { useLocale } from "@/lib/i18n";
import { healthConnectRouteText } from "@/lib/i18n/healthConnectRoute";
import { requestExerciseRoute, supportsExerciseRouteImport } from "@/lib/healthConnect";
import { currentAuthGeneration, isAuthStale } from "@/lib/accessToken";
import { useUnit } from "@/lib/UnitContext";
import { formatDistance, formatPace } from "@/lib/units";
import { formatClock } from "@/lib/workoutDisplay";
import { loadImportRows } from "./loadImportRows";
import { SamsungHealthGuide } from "./SamsungHealthGuide";

type ConflictChoice = "replace" | "keep";

/**
 * Health Connect 가져오기 목록(설계 5.2 A·C·D).
 * - 새 기록: 체크해서 가져온다(기본 전부 선택).
 * - 충돌: "가져온 기록으로 바꾸기" 또는 "기존 기록 유지"(기본). 둘 다 보관은 같은 운동을 두 번 세므로 없다.
 *   "기존 기록 유지"를 고르면 이 기기에서 다시 묻지 않는다.
 */
export function HealthConnectImportSheet({
  user,
  start,
  initialRows,
  onClose,
  onDone,
  onRowsChanged,
  includeImported = false,
}: {
  user: User;
  /** Health Connect를 읽기 시작할 시각(배너: 마지막 확인 무렵, 백필: 30일 전). */
  start: Date;
  /** 배너가 이미 읽어 둔 목록. 없으면 열 때 읽는다. */
  initialRows?: ImportRow[];
  onClose: () => void;
  /** 가져오기를 마쳤을 때(새로 가져온 건수). */
  onDone?: (importedCount: number) => void;
  onRowsChanged?: (rows: ImportRow[]) => void;
  includeImported?: boolean;
}) {
  const { t, locale } = useLocale();
  const routeText = healthConnectRouteText[locale];
  const { unit } = useUnit();
  const [rows, setRows] = useState<ImportRow[] | null>(initialRows ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set((initialRows ?? []).filter((r) => r.status === "new").map((r) => r.key)),
  );
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [routesSupported, setRoutesSupported] = useState(false);
  const [addingRoute, setAddingRoute] = useState(false);
  const requestingRoute = useRef(false);

  useEffect(() => {
    if (initialRows) void supportsExerciseRouteImport().then(setRoutesSupported);
  }, [initialRows]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const supported = await supportsExerciseRouteImport();
      setRoutesSupported(supported);
      const loaded = await loadImportRows(user, start, includeImported && supported);
      setRows(loaded);
      setSelected(new Set(loaded.filter((r) => r.status === "new").map((r) => r.key)));
    } catch {
      setRows([]);
      setLoadError(t.hc_read_failed);
    }
  }, [user, start, includeImported, t.hc_read_failed]);

  useEffect(() => {
    if (initialRows) return;
    void load();
  }, [initialRows, load]);

  const newRows = useMemo(() => (rows ?? []).filter((r) => r.status === "new"), [rows]);
  const conflictRows = useMemo(() => (rows ?? []).filter((r) => r.status === "conflict"), [rows]);
  const canConfirmKeep = conflictRows.some((r) => choices[r.key] === "keep");

  const toImport: WorkoutImportItem[] = useMemo(() => {
    const items = newRows.filter((r) => selected.has(r.key)).map((r) => r.item);
    for (const r of conflictRows) {
      if (!r.conflictInBatch && choices[r.key] === "replace") items.push(withReplacement(r));
    }
    return items;
  }, [newRows, conflictRows, selected, choices]);

  // 가져오는 중엔 시트를 닫지 않는다 — BottomSheet의 백 인터셉터는 닫힐 때까지 남으므로
  // 닫기 콜백을 비워 두면 백을 몇 번 눌러도 시트가 유지된다.
  const busy = progress != null || addingRoute;

  function close() {
    if (busy) return;
    if (rows) onRowsChanged?.(rows.map((row) => ({ ...row, item: { ...row.item, path: undefined } })));
    onClose();
  }

  function toggle(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function addRoute(row: ImportRow) {
    if (busy || requestingRoute.current) return;
    requestingRoute.current = true;
    setAddingRoute(true);
    const generation = currentAuthGeneration();
    try {
      const path = await requestExerciseRoute(row.session);
      if (isAuthStale(generation)) return;
      if (!path) {
        toast(routeText.noRoute);
        return;
      }
      const item = { ...row.item, path };
      if (row.status === "imported") {
        const result = await importWorkouts([item], user);
        if (isAuthStale(generation)) return;
        if (result.imported.length === 0) {
          toast(routeText.noRoute);
          return;
        }
        toast.success(t.hc_import_done(result.imported.length));
      }
      setRows((current) => current?.map((entry) => entry.key === row.key ? { ...entry, item } : entry) ?? null);
    } catch {
      if (!isAuthStale(generation)) setImportError(t.hc_import_failed);
    } finally {
      requestingRoute.current = false;
      setAddingRoute(false);
    }
  }

  async function onImport() {
    if (busy || !rows || (toImport.length === 0 && !canConfirmKeep)) return;
    setImportError(null);
    const batches = [
      ...chunk(toImport.filter((item) => !item.path), IMPORT_BATCH_SIZE),
      ...chunk(toImport.filter((item) => item.path), 4),
    ];
    const responses: WorkoutImportResponse[] = [];
    setProgress({ done: 0, total: toImport.length });
    let failed = false;
    try {
      for (const batch of batches) {
        responses.push(await importWorkouts(batch, user));
        setProgress((p) => (p ? { ...p, done: Math.min(p.total, p.done + batch.length) } : p));
      }
    } catch {
      failed = true;
    }
    const merged = mergeImportResponses(responses);
    const keyOf = (item: { externalApp: string | null; externalId: string | null }) =>
      item.externalApp != null && item.externalId != null ? importKey(item.externalApp, item.externalId) : null;
    const conflicts = new Map(merged.conflicts.map((conflict) => [keyOf(conflict), conflict]));
    const resolved = new Set([...merged.imported, ...merged.skipped].map(keyOf));
    // 서버가 값이 잘못됐다고 거부한 기록(INVALID_*·TOO_OLD) — 다시 보내도 같은 결과라 다시 묻지 않는다.
    // 숨기지 않으면 배너가 같은 기록을 계속 내밀고 매번 실패한다.
    const rejected = merged.skipped.filter((skip) => skip.reason !== "DUPLICATE_EXTERNAL");
    const rejectedKeys = rejected.map(keyOf).filter((key): key is string => key != null);
    // 사용자가 "기존 기록 유지"를 고른 충돌, 같은 운동이 다른 앱에도 있어 건너뛴 항목,
    // 선택을 해제한 새 기록은 다시 묻지 않는다.
    const dismissed = [
      ...(failed ? [] : [
        ...conflictRows.filter((r) => r.conflictInBatch || choices[r.key] !== "replace").map((r) => r.key),
        ...newRows.filter((r) => !selected.has(r.key)).map((r) => r.key),
      ]),
      ...rejectedKeys,
    ];
    const dismissedKeys = new Set(dismissed);
    const remaining = rows.flatMap((row): ImportRow[] => {
      const conflict = conflicts.get(row.key);
      if (conflict) {
        return [{
          ...row,
          status: "conflict",
          reason: conflict.reason,
          conflictWith: conflict.conflictWith,
          conflictInBatch: conflict.conflictWith.some((entry) => entry.recordId == null),
        }];
      }
      return resolved.has(row.key) || dismissedKeys.has(row.key) ? [] : [row];
    });
    addDismissed(user.uid, dismissed);
    const count = merged.imported.length;
    if (count > 0) toast.success(t.hc_import_done(count));
    if (rejected.length > 0) toast.error(t.hc_import_rejected(rejected.length));
    setProgress(null);
    if (failed || remaining.length > 0) {
      setRows(remaining);
      setChoices((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !conflicts.has(key))));
      // 열린 시트는 오류를 표시할 수 있어야 하므로 빈 목록은 닫을 때 배너에 넘긴다.
      if (remaining.length > 0) {
        onRowsChanged?.(remaining.map((row) => ({ ...row, item: { ...row.item, path: undefined } })));
      }
      if (failed) setImportError(t.hc_import_failed);
      return;
    }
    setLastSyncedAt(user.uid, new Date());
    if (count === 0 && rejected.length === 0) toast(t.hc_import_none);
    onDone?.(count);
    onClose();
  }

  function existingLabel(w: WorkoutImportConflictWith): string {
    const kind =
      w.workoutType === "GPS"
        ? t.hc_existing_gps
        : w.workoutType === "INDOOR"
          ? t.hc_existing_indoor
          : t.hc_existing_imported;
    return `${kind} · ${formatDateTimeMinute(w.startedAt, locale)} · ${formatDistance(w.distanceM, unit)}`;
  }

  function rowSummary(r: ImportRow) {
    const { item, session } = r;
    return (
      <>
        <div className="text-sm font-semibold text-zinc-900">
          {formatDateTimeMinute(item.startedAt, locale)}
          {session.treadmill ? (
            <span className="ml-1.5 rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
              {t.hc_treadmill}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 text-xs tabular-nums text-zinc-600">
          {formatDistance(item.distanceM, unit)} · {formatClock(item.durationSec)} ·{" "}
          {formatPace(item.distanceM, item.durationSec, unit)}
        </div>
        <div className="mt-0.5 truncate text-xs text-zinc-400">
          {appDisplayName(session.packageName, session.appLabel)}
        </div>
      </>
    );
  }

  function routeButton(row: ImportRow) {
    if (!routesSupported || row.session.treadmill) return null;
    return row.item.path ? <p className="text-xs text-muted">{routeText.ready}</p> : (
      <button type="button" className="min-h-11 text-left text-xs font-semibold underline"
        disabled={busy} onClick={() => void addRoute(row)}>{routeText.add}</button>
    );
  }

  return (
    <BottomSheet
      onClose={close}
      panelClassName="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-hero border border-line bg-panel shadow-float sm:rounded-hero"
    >
      <SheetHeader title={t.hc_sheet_title} onClose={close} bordered closeLabel={t.close} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {loadError ? <Alert className="mb-3">{loadError}</Alert> : null}
        {rows == null ? (
          <p className="py-8 text-center text-sm text-zinc-500">{t.hc_loading}</p>
        ) : rows.length === 0 ? (
          <div className="py-4">
            <p className="text-center text-sm text-zinc-500">{t.hc_empty}</p>
            <SamsungHealthGuide className="mt-4" />
          </div>
        ) : (
          <>
            {newRows.length > 0 ? (
              <section>
                <h3 className="text-xs font-semibold text-zinc-500">{t.hc_new_section}</h3>
                <ul className="mt-2 divide-y divide-zinc-100">
                  {newRows.map((r) => (
                    <li key={r.key}>
                      <label className="flex cursor-pointer items-start gap-3 py-3">
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 accent-zinc-900"
                          checked={selected.has(r.key)}
                          onChange={() => toggle(r.key)}
                          disabled={busy}
                        />
                        <div className="min-w-0 flex-1">{rowSummary(r)}</div>
                      </label>
                      {routeButton(r)}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {conflictRows.length > 0 ? (
              <section className={newRows.length > 0 ? "mt-5" : ""}>
                <h3 className="text-xs font-semibold text-zinc-500">{t.hc_conflict_section}</h3>
                <ul className="mt-2 space-y-3">
                  {conflictRows.map((r) => (
                    <li key={r.key} className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                      {rowSummary(r)}
                      <p className="mt-2 text-xs font-medium text-amber-800">
                        {r.reason === "SAME_WORKOUT" ? t.hc_conflict_same : t.hc_conflict_overlap}
                      </p>
                      {r.conflictInBatch ? (
                        <p className="mt-1 text-xs text-amber-700">{t.hc_conflict_in_batch}</p>
                      ) : (
                        <>
                          <ul className="mt-1 space-y-0.5">
                            {(r.conflictWith ?? []).map((w) => (
                              <li key={`${w.recordId}-${w.startedAt}`} className="text-xs text-zinc-600">
                                {t.hc_conflict_existing(existingLabel(w))}
                              </li>
                            ))}
                          </ul>
                          <div className="mt-2 flex gap-2" role="radiogroup">
                            {(["keep", "replace"] as const).map((choice) => {
                              const active = (choices[r.key] ?? "keep") === choice;
                              return (
                                <button
                                  key={choice}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  disabled={busy}
                                  onClick={() => setChoices((c) => ({ ...c, [r.key]: choice }))}
                                  className={`flex-1 rounded-lg border px-2 py-1.5 text-xs font-medium ${
                                    active
                                      ? "border-zinc-900 bg-zinc-900 text-white"
                                      : "border-zinc-200 bg-white text-zinc-700"
                                  }`}
                                >
                                  {choice === "keep" ? t.hc_conflict_keep : t.hc_conflict_replace}
                                </button>
                              );
                            })}
                          </div>
                          {choices[r.key] === "replace" ? routeButton(r) : null}
                          {choices[r.key] === "replace" ? (
                            <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">{t.hc_replace_note}</p>
                          ) : null}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {rows.some((r) => r.status === "imported") ? (
              <section className="mt-5">
                <h3 className="text-xs font-semibold text-muted">{routeText.imported}</h3>
                <ul className="mt-2 divide-y divide-zinc-100">
                  {rows.filter((r) => r.status === "imported").map((r) => (
                    <li key={r.key} className="py-3">{rowSummary(r)}{routeButton(r)}</li>
                  ))}
                </ul>
              </section>
            ) : null}
            <p className="mt-4 text-[11px] leading-relaxed text-zinc-400">{t.hc_race_note}</p>
          </>
        )}
        {importError ? <Alert className="mt-3">{importError}</Alert> : null}
      </div>
      {rows && rows.length > 0 ? (
        <div className="border-t border-zinc-100 px-5 py-3">
          <Button className="w-full" disabled={busy || (toImport.length === 0 && !canConfirmKeep)} onClick={() => void onImport()}>
            {progress ? t.hc_importing(progress.done, progress.total) : toImport.length > 0 ? t.hc_import_btn(toImport.length) : t.confirm}
          </Button>
        </div>
      ) : null}
    </BottomSheet>
  );
}
