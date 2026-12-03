import {
  clearHistoryData,
  getMeta,
  getVisitsRange,
  replaceHistoryData
} from "../shared/db.js";
import {
  buildHistoryRecords,
  compositeConfidence,
  confidenceLabel
} from "../background/history-core.js";
import { reconcileVisits } from "../shared/merge.js";
import { localDateKey } from "../background/stats.js";

const MAX_URLS = 20000;
const MAX_VISITS = 100000;
const MAX_RESULTS_PER_WINDOW = 5000;
const WINDOW_DAYS = 31;
const CONCURRENCY = 8;

function buildWindows(startTime, endTime) {
  const windows = [];
  const span = WINDOW_DAYS * 86400000;
  let end = endTime;
  while (end > startTime) {
    const start = Math.max(startTime, end - span);
    windows.push({ startTime: start, endTime: end });
    end = start - 1;
  }
  return windows;
}

export async function getImportStats() {
  return getMeta("historyImport");
}

export async function clearImportedHistory() {
  await clearHistoryData();
}

export async function importHistory({
  days = 90,
  settings = {},
  onProgress = () => {}
} = {}) {
  if (!globalThis.chrome?.history?.search) {
    throw new Error("Chrome history is unavailable on this page.");
  }

  const now = Date.now();
  const startTime = days > 0 ? now - days * 86400000 : 0;
  const endTime = now;
  const windows = buildWindows(startTime, endTime);

  const urls = new Map();
  const windowStats = [];
  const capsHit = [];
  let truncatedWindows = 0;
  let urlsCapHit = false;

  for (let index = 0; index < windows.length; index += 1) {
    const window = windows[index];
    let results = [];
    try {
      results = await chrome.history.search({
        text: "",
        startTime: window.startTime,
        endTime: window.endTime,
        maxResults: MAX_RESULTS_PER_WINDOW
      });
    } catch {
      results = [];
    }

    const truncated = results.length >= MAX_RESULTS_PER_WINDOW;
    if (truncated) truncatedWindows += 1;
    windowStats.push({ truncated, found: results.length });

    for (const item of results) {
      if (!item.url) continue;
      if (urls.has(item.url)) continue;
      if (urls.size >= MAX_URLS) {
        urlsCapHit = true;
        break;
      }
      urls.set(item.url, item);
    }

    onProgress(
      `Reading history\u2026 window ${index + 1}/${windows.length} \u00b7 ${
        urls.size
      } pages`
    );
  }

  if (urlsCapHit) capsHit.push("urls");

  const urlList = [...urls.values()];
  const historyVisits = [];
  const visitIds = new Set();
  let index = 0;
  let scanned = 0;
  let visitsCapHit = false;

  const worker = async () => {
    while (index < urlList.length && !visitsCapHit) {
      const item = urlList[index];
      index += 1;
      try {
        const raw = await chrome.history.getVisits({ url: item.url });
        for (const visit of raw) {
          if (!Number.isFinite(visit.visitTime)) continue;
          if (visit.visitTime < startTime || visit.visitTime > endTime) {
            continue;
          }
          const visitId =
            visit.visitId != null
              ? String(visit.visitId)
              : `${visit.visitTime}|${item.url}`;
          if (visitIds.has(visitId)) continue;
          if (historyVisits.length >= MAX_VISITS) {
            visitsCapHit = true;
            break;
          }
          visitIds.add(visitId);
          historyVisits.push({
            visitId,
            url: item.url,
            title: item.title || "",
            visitTime: visit.visitTime,
            transition: visit.transition || null,
            referringVisitId:
              visit.referringVisitId != null
                ? String(visit.referringVisitId)
                : null,
            isLocal:
              typeof visit.isLocal === "boolean" ? visit.isLocal : null
          });
        }
      } catch {
        // A URL can disappear from history mid-read; skip it.
      }
      scanned += 1;
      if (scanned % 250 === 0) {
        onProgress(
          `Reading history\u2026 ${scanned}/${urlList.length} pages \u00b7 ${historyVisits.length} visits`
        );
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, urlList.length) }, worker)
  );

  if (visitsCapHit) capsHit.push("visits");

  onProgress("Reconciling visits against live tracking\u2026");
  const liveVisits = await getVisitsRange(startTime, endTime);
  const reconciled = reconcileVisits({ liveVisits, historyVisits });

  const sessionGapMs =
    Math.max(1, Number(settings.sessionGapMinutes) || 5) * 60000;
  const records = buildHistoryRecords(reconciled.historyVisits, {
    sessionGapMs,
    excludedDomains: settings.excludedDomains || [],
    excludeSynced: true
  });

  let coveredStart = null;
  let coveredEnd = null;
  const coveredDays = new Set();
  for (const visit of historyVisits) {
    coveredStart =
      coveredStart == null ? visit.visitTime : Math.min(coveredStart, visit.visitTime);
    coveredEnd =
      coveredEnd == null ? visit.visitTime : Math.max(coveredEnd, visit.visitTime);
    coveredDays.add(localDateKey(visit.visitTime));
  }

  const completedWindows = windowStats.filter((entry) => !entry.truncated).length;
  const coverageRatio =
    windows.length > 0 ? completedWindows / windows.length : 0;
  const truncated =
    truncatedWindows > 0 || urlsCapHit || visitsCapHit;
  const coverageDimension = coverageRatio * (truncated ? 0.6 : 1);
  const dimensions = {
    ...records.stats.confidence.dimensions,
    coverage: coverageDimension
  };
  const durationConfidence = compositeConfidence(dimensions);
  const visitCountConfidence =
    coverageRatio * (urlsCapHit || visitsCapHit ? 0.6 : 1);

  const stats = {
    at: now,
    days,
    startTime,
    endTime,
    requestedDays: days,
    coveredStart,
    coveredEnd,
    coveredDays: coveredDays.size,
    windowsRequested: windows.length,
    windowsCompleted: completedWindows,
    coverageRatio,
    truncated,
    truncatedWindows,
    capsHit,
    urlsFound: urls.size,
    visitsFound: historyVisits.length,
    visits: records.stats.aggregatedVisits,
    rawVisits: records.stats.visits,
    sessions: records.stats.sessions,
    lowSeconds: records.stats.lowSeconds,
    moderateSeconds: records.stats.moderateSeconds,
    liberalSeconds: records.stats.liberalSeconds,
    estimatedSeconds: records.stats.moderateSeconds,
    skippedSynced: records.stats.skippedSynced,
    skippedUntrackable: records.stats.skippedUntrackable,
    skippedExcluded: records.stats.skippedExcluded,
    confirmedDuplicates: reconciled.confirmed,
    possibleDuplicates: reconciled.possible,
    localityAvailable: records.stats.localityAvailable,
    confidence: {
      dimensions,
      duration: durationConfidence,
      label: confidenceLabel(durationConfidence),
      visitCount: visitCountConfidence,
      visitCountLabel: confidenceLabel(visitCountConfidence)
    },
    estimated: true
  };

  onProgress(
    `Writing ${records.stats.aggregatedVisits} visits across ${records.stats.sessions} sessions\u2026`
  );
  await replaceHistoryData({
    visits: records.visits,
    sessions: records.sessions,
    daily: records.daily,
    stats
  });

  return stats;
}
