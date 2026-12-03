import { clearHistoryData, getMeta } from "../shared/db.js";
import {
  getImportStats,
  getSyncStatus,
  historyAvailable,
  syncHistory,
  SYNC_STALE_MS
} from "../background/history-sync.js";

export { getImportStats, getSyncStatus, historyAvailable, SYNC_STALE_MS };

export async function clearImportedHistory() {
  await clearHistoryData();
  await getMeta("historySyncStatus");
}

export function importHistory({ days = 365, mode = "full", settings = {}, onProgress } = {}) {
  return syncHistory({ days, mode, settings, onProgress });
}
