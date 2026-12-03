// Chrome history ingestion. Runs in the service worker (automatic, on install,
// startup and hourly) and in the dashboard (manual / first-open fallback).
// Both paths share one Web Lock so only a single sync runs at a time.

import {
  getAllHistoryVisits,
  getMeta,
  getVisitsRange,
  replaceHistoryData,
  setMeta
} from "../shared/db.js";
import {
  buildHistoryRecords,
  compositeConfidence,
  confidenceLabel
} from "./history-core.js";
import { reconcileVisits } from "../shared/merge.js";
import { localDateKey, startOfDay } from "../shared/format.js";

const MAX_URLS = 80000;
const MAX_VISITS = 500000;
// Chrome's default is 100 when maxResults is omitted/0, so always ask for more.
const MAX_RESULTS_PER_QUERY = 10000;
const INITIAL_WINDOW_DAYS = 31;
const MIN_SPLIT_MS = 60 * 60000;
const CONCURRENCY = 12;
const LOCK_NAME = "focusstats-history-sync";
export const SYNC_STALE_MS = 20 * 60000;

export const FULL_IMPORT_DAYS = 365;

export function historyAvailable() {
  return Boolean(globalThis.chrome?.history?.search);
}

async function setStatus(status) {
  try {
    await setMeta("historySyncStatus", { ...status, updatedAt: Date.now() });
  } catch {
    // status is advisory only
  }
}

export function getSyncStatus() {
  return getMeta("historySyncStatus");
}

/**
 * Search a time range, splitting it in half whenever Chrome returns a full
 * page of results, so a busy month is never silently truncated.
 */
async function collectUrls(startTime, endTime, onProgress) {
  const urls = new Map();
  let truncatedLeaves = 0;
  let leaves = 0;
  let urlsCapHit = false;

  const span = INITIAL_WINDOW_DAYS * 86400000;
  const stack = [];
  for (let end = endTime; end > startTime; ) {
    const start = Math.max(startTime, end - span);
    stack.push({ startTime: start, endTime: end });
    end = start - 1;
  }

  while (stack.length) {
    const win = stack.pop();
    let results = [];
    try {
      results = await chrome.history.search({
        text: "",
        startTime: win.startTime,
        endTime: win.endTime,
        maxResults: MAX_RESULTS_PER_QUERY
      });
    } catch {
      results = [];
    }

    const full = results.length >= MAX_RESULTS_PER_QUERY;
    if (full && win.endTime - win.startTime > MIN_SPLIT_MS) {
      const mid = Math.floor((win.startTime + win.endTime) / 2);
      stack.push(
        { startTime: win.startTime, endTime: mid },
        { startTime: mid + 1, endTime: win.endTime }
      );
      continue;
    }

    leaves += 1;
    if (full) truncatedLeaves += 1;
    for (const item of results) {
      if (!item.url || urls.has(item.url)) continue;
      if (urls.size >= MAX_URLS) {
        urlsCapHit = true;
        break;
      }
      urls.set(item.url, item);
    }
    onProgress(`Scanning Chrome history… ${urls.size.toLocaleString()} pages found`);
  }

  return { urls, leaves, truncatedLeaves, urlsCapHit };
}

async function collectVisits(urlList, startTime, endTime, onProgress) {
  const historyVisits = [];
  const seen = new Set();
  let cursor = 0;
  let scanned = 0;
  let visitsCapHit = false;

  const worker = async () => {
    while (cursor < urlList.length && !visitsCapHit) {
      const item = urlList[cursor];
      cursor += 1;
      try {
        const raw = await chrome.history.getVisits({ url: item.url });
        for (const visit of raw) {
          if (!Number.isFinite(visit.visitTime)) continue;
          if (visit.visitTime < startTime || visit.visitTime > endTime) continue;
          const visitId =
            visit.visitId != null ? String(visit.visitId) : `${visit.visitTime}|${item.url}`;
          if (seen.has(visitId)) continue;
          if (historyVisits.length >= MAX_VISITS) {
            visitsCapHit = true;
            break;
          }
          seen.add(visitId);
          historyVisits.push({
            visitId,
            url: item.url,
            title: item.title || "",
            visitTime: visit.visitTime,
            transition: visit.transition || null,
            referringVisitId:
              visit.referringVisitId != null ? String(visit.referringVisitId) : null,
            isLocal: typeof visit.isLocal === "boolean" ? visit.isLocal : null
          });
        }
      } catch {
        // URL vanished mid-read; skip it.
      }
      scanned += 1;
      if (scanned % 200 === 0) {
        onProgress(
          `Reading visits… ${scanned.toLocaleString()}/${urlList.length.toLocaleString()} pages · ${historyVisits.length.toLocaleString()} visits`
        );
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, urlList.length) }, worker)
  );
  return { historyVisits, visitsCapHit };
}

function totalsFromStoredVisits(visits) {
  let low = 0;
  let moderate = 0;
  let liberal = 0;
  let count = 0;
  const sessions = new Set();
  let first = null;
  let last = null;
  const days = new Set();
  for (const v of visits) {
    if (v.dedupe === "confirmed") continue;
    count += 1;
    if (v.sessionId) sessions.add(v.sessionId);
    const mod = (v.dwellMs ?? 0) / 1000;
    moderate += mod;
    low += (v.dwellLowMs ?? v.dwellMs ?? 0) / 1000;
    liberal += (v.dwellLiberalMs ?? v.dwellMs ?? 0) / 1000;
    if (Number.isFinite(v.startedAt)) {
      first = first == null ? v.startedAt : Math.min(first, v.startedAt);
      last = last == null ? v.startedAt : Math.max(last, v.startedAt);
      days.add(localDateKey(v.startedAt));
    }
  }
  return {
    visits: count,
    sessions: sessions.size,
    lowSeconds: low,
    moderateSeconds: moderate,
    liberalSeconds: liberal,
    coveredStart: first,
    coveredEnd: last,
    coveredDays: days.size
  };
}

async function runImport({ mode, days, settings, onProgress }) {
  const now = Date.now();
  const previous = await getMeta("historyImport");

  let startTime = days > 0 ? startOfDay(now - days * 86400000) : 0;
  let incremental = false;
  if (mode === "incremental" && previous?.endTime) {
    // Re-read from the day before the last sync so edits near the boundary
    // and late-arriving synced visits are picked up, but nothing older.
    startTime = startOfDay(previous.endTime - 86400000);
    incremental = true;
  }
  const endTime = now;

  onProgress(incremental ? "Checking for new history…" : "Scanning Chrome history…");
  const found = await collectUrls(startTime, endTime, onProgress);
  const urlList = [...found.urls.values()];
  const { historyVisits, visitsCapHit } = await collectVisits(
    urlList,
    startTime,
    endTime,
    onProgress
  );

  onProgress("Reconciling with live tracking…");
  const liveVisits = await getVisitsRange(startTime, endTime);
  const reconciled = reconcileVisits({ liveVisits, historyVisits });

  const sessionGapMs = Math.max(1, Number(settings.sessionGapMinutes) || 5) * 60000;
  const records = buildHistoryRecords(reconciled.historyVisits, {
    sessionGapMs,
    excludedDomains: settings.excludedDomains || [],
    excludeSynced: true
  });

  const completedLeaves = found.leaves - found.truncatedLeaves;
  const coverageRatio = found.leaves > 0 ? completedLeaves / found.leaves : 1;
  const truncated = found.truncatedLeaves > 0 || found.urlsCapHit || visitsCapHit;
  const capsHit = [];
  if (found.urlsCapHit) capsHit.push("urls");
  if (visitsCapHit) capsHit.push("visits");
  const dimensions = {
    ...records.stats.confidence.dimensions,
    coverage: coverageRatio * (truncated ? 0.6 : 1)
  };
  const durationConfidence = compositeConfidence(dimensions);
  const visitCountConfidence = coverageRatio * (found.urlsCapHit || visitsCapHit ? 0.6 : 1);

  const keepBefore = incremental
    ? { ms: startTime, date: localDateKey(startTime) }
    : null;

  onProgress(`Saving ${records.stats.aggregatedVisits.toLocaleString()} visits…`);
  await replaceHistoryData({
    visits: records.visits,
    sessions: records.sessions,
    daily: records.daily,
    keepBefore
  });

  // Totals always describe everything stored, not just this run.
  const totals = totalsFromStoredVisits(await getAllHistoryVisits());
  const stats = {
    at: now,
    days: days || previous?.days || 0,
    requestedDays: days || previous?.requestedDays || 0,
    startTime: incremental ? previous?.startTime ?? startTime : startTime,
    endTime,
    ...totals,
    windowsRequested: found.leaves,
    windowsCompleted: completedLeaves,
    coverageRatio,
    truncated,
    truncatedWindows: found.truncatedLeaves,
    capsHit,
    urlsFound: found.urls.size,
    visitsFound: historyVisits.length,
    rawVisits: totals.visits,
    estimatedSeconds: totals.moderateSeconds,
    skippedSynced: records.stats.skippedSynced,
    skippedUntrackable: records.stats.skippedUntrackable,
    skippedExcluded: records.stats.skippedExcluded,
    confirmedDuplicates: reconciled.confirmed,
    possibleDuplicates: reconciled.possible,
    localityAvailable: records.stats.localityAvailable,
    lastMode: incremental ? "incremental" : "full",
    confidence: {
      dimensions,
      duration: durationConfidence,
      label: confidenceLabel(durationConfidence),
      visitCount: visitCountConfidence,
      visitCountLabel: confidenceLabel(visitCountConfidence)
    },
    estimated: true
  };
  await setMeta("historyImport", stats);
  return stats;
}

/**
 * Run a sync under a cross-context lock.
 * Returns the stats, or `{ skipped: true }` if another context is already syncing.
 */
export async function syncHistory({
  mode = "full",
  days = FULL_IMPORT_DAYS,
  settings = {},
  onProgress = () => {}
} = {}) {
  if (!historyAvailable()) {
    const message =
      "Chrome history access is unavailable. Check that FocusStats has the “Read your browsing history” permission.";
    await setStatus({ state: "error", message });
    throw new Error(message);
  }

  const run = async () => {
    const report = (message) => {
      onProgress(message);
      setStatus({ state: "running", message, startedAt });
    };
    const startedAt = Date.now();
    await setStatus({ state: "running", message: "Starting…", startedAt });
    try {
      const stats = await runImport({ mode, days, settings, onProgress: report });
      await setStatus({
        state: "idle",
        message: "Up to date",
        finishedAt: Date.now(),
        visits: stats.visits
      });
      return stats;
    } catch (error) {
      await setStatus({ state: "error", message: String(error?.message || error) });
      throw error;
    }
  };

  if (globalThis.navigator?.locks?.request) {
    return navigator.locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) return { skipped: true };
      return run();
    });
  }
  return run();
}

export async function getImportStats() {
  return getMeta("historyImport");
}
