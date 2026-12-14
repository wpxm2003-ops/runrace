import type { User } from "firebase/auth";
import { previewWorkoutImport } from "@/lib/api";
import { readRunningSessions } from "@/lib/healthConnect";
import {
  IMPORT_BATCH_SIZE,
  buildImportRows,
  chunk,
  getDismissed,
  mergeImportResponses,
  toImportItem,
  type ImportRow,
} from "@/lib/healthConnectImport";

/**
 * Health Connect에서 [start, 지금) 러닝을 읽고 서버 미리보기로 분류해 목록 행을 만든다.
 * 이미 가져온 기록·숨긴 기록은 빠진다. 권한이 없거나 읽기에 실패하면 예외를 던진다.
 */
export async function loadImportRows(user: User, start: Date, includeImported = false): Promise<ImportRow[]> {
  const sessions = await readRunningSessions(start);
  const items = sessions.map(toImportItem).filter((it) => it != null);
  if (items.length === 0) return [];
  const responses = [];
  for (const batch of chunk(items, IMPORT_BATCH_SIZE)) {
    responses.push(await (includeImported ? previewWorkoutImport(batch, user, true) : previewWorkoutImport(batch, user)));
  }
  return buildImportRows(sessions, mergeImportResponses(responses), getDismissed(user.uid), includeImported);
}
