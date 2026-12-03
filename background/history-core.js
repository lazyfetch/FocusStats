import { isLongStayDomain } from "../shared/categories.js";
import {
  clampTitle,
  domainFromUrl,
  isExcludedDomain,
  isTrackableUrl,
  localDateKey,
  localHour,
  localWeekday,
  normalizeUrl,
  splitSecondsByDateHour
} from "./stats.js";

export const HISTORY_DEFAULT_CAP_MS = 5 * 60000;
export const HISTORY_TERMINAL_MS = 60000;
export const HISTORY_LOW_CAP_MS = 60000;
export const HISTORY_MODERATE_CAP_MS = 5 * 60000;
export const HISTORY_LIBERAL_CAP_MS = 10 * 60000;

const CONFIDENCE_WEIGHTS = {
  locality: 0.2,
  transition: 0.2,
  interval: 0.25,
  session: 0.15,
  coverage: 0.2
};

export function transitionQuality(transition) {
  if (transition === "auto_subframe" || transition === "manual_subframe") {
    return { skip: true, quality: 0 };
  }
  switch (transition) {
    case "typed":
    case "link":
    case "form_submit":
    case "reload":
    case "keyword":
      return { skip: false, quality: 0.95 };
    case "auto_bookmark":
      return { skip: false, quality: 0.75 };
    case "auto_toplevel":
    case "generated":
    case "keyword_generated":
      return { skip: false, quality: 0.5 };
    default:
      return { skip: false, quality: transition ? 0.4 : 0.55 };
  }
}

export function localityQuality(isLocal) {
  if (isLocal === true) return 1;
  if (isLocal === false) return 0.2;
  return null;
}

export function estimateDwellScenarios(
  visits,
  {
    lowCapMs = HISTORY_LOW_CAP_MS,
    moderateCapMs = HISTORY_MODERATE_CAP_MS,
    liberalCapMs = HISTORY_LIBERAL_CAP_MS,
    terminalMs = HISTORY_TERMINAL_MS
  } = {}
) {
  const sorted = [...(visits || [])]
    .filter((visit) => Number.isFinite(visit.visitTime))
    .sort((a, b) => a.visitTime - b.visitTime);

  return sorted.map((visit, index) => {
    const next = sorted[index + 1];
    const terminal = !next;
    // Streaming, music and games routinely mean one long uninterrupted page,
    // so a short gap-cap would badly undercount them. Widen caps for those.
    const longStay = visit.domain ? isLongStayDomain(visit.domain) : false;
    const lowCap = longStay ? Math.max(lowCapMs, 5 * 60000) : lowCapMs;
    const modCap = longStay ? Math.max(moderateCapMs, 20 * 60000) : moderateCapMs;
    const libCap = longStay ? Math.max(liberalCapMs, 45 * 60000) : liberalCapMs;
    const gap = terminal ? null : Math.max(0, next.visitTime - visit.visitTime);
    const low = terminal ? null : Math.min(gap, lowCap);
    const moderate = terminal ? null : Math.min(gap, modCap);
    const liberal = terminal
      ? Math.min(terminalMs, libCap)
      : Math.min(gap, libCap);
    const intervalQuality = terminal
      ? 0
      : gap <= modCap
      ? 1
      : gap <= libCap
      ? 0.6
      : 0.25;

    return {
      ...visit,
      terminal,
      durationKnown: !terminal,
      dwell: { low, moderate, liberal },
      dwellMs: moderate,
      intervalQuality
    };
  });
}

function visitIdFor(item) {
  if (item.visitId != null) return `hist-${item.visitId}`;
  return `hist-${item.visitTime}-${normalizeUrl(item.url || "")}`;
}

function meanOf(values) {
  const list = values.filter((value) => Number.isFinite(value));
  if (!list.length) return null;
  return list.reduce((total, value) => total + value, 0) / list.length;
}

export function compositeConfidence(dimensions = {}) {
  let weighted = 0;
  let totalWeight = 0;
  for (const [key, weight] of Object.entries(CONFIDENCE_WEIGHTS)) {
    const value = dimensions[key];
    if (!Number.isFinite(value)) continue;
    weighted += value * weight;
    totalWeight += weight;
  }
  return totalWeight ? weighted / totalWeight : null;
}

export function confidenceLabel(value) {
  if (!Number.isFinite(value)) return "unknown";
  if (value >= 0.8) return "high";
  if (value >= 0.5) return "medium";
  return "low";
}

function sessionQualityFor(sessions) {
  if (!sessions.length) return null;
  const usable = sessions.filter(
    (session) => session.seconds > 0 && session.visitCount > 0
  ).length;
  return usable / sessions.length;
}

export function buildHistoryRecords(rawVisits, options = {}) {
  const {
    sessionGapMs = HISTORY_DEFAULT_CAP_MS,
    excludedDomains = [],
    excludeSynced = true
  } = options;

  const stats = {
    rawVisits: Array.isArray(rawVisits) ? rawVisits.length : 0,
    visits: 0,
    aggregatedVisits: 0,
    sessions: 0,
    lowSeconds: 0,
    moderateSeconds: 0,
    liberalSeconds: 0,
    skippedSynced: 0,
    skippedUntrackable: 0,
    skippedExcluded: 0,
    skippedInvalid: 0,
    confirmedDuplicates: 0,
    possibleDuplicates: 0,
    localityAvailable: false,
    confidence: {
      dimensions: {
        locality: null,
        transition: null,
        interval: null,
        session: null
      },
      duration: null,
      label: "unknown"
    }
  };

  const filtered = [];

  for (const raw of rawVisits || []) {
    if (!Number.isFinite(raw.visitTime)) {
      stats.skippedInvalid += 1;
      continue;
    }
    if (excludeSynced && raw.isLocal === false) {
      stats.skippedSynced += 1;
      continue;
    }

    const url = normalizeUrl(raw.url || "");
    if (!isTrackableUrl(url)) {
      stats.skippedUntrackable += 1;
      continue;
    }
    const domain = domainFromUrl(url);
    if (!domain || isExcludedDomain(domain, excludedDomains)) {
      stats.skippedExcluded += 1;
      continue;
    }

    const transition = transitionQuality(raw.transition);
    if (transition.skip) {
      stats.skippedUntrackable += 1;
      continue;
    }
    if (raw.isLocal === true || raw.isLocal === false) {
      stats.localityAvailable = true;
    }

    filtered.push({
      ...raw,
      url,
      domain,
      transitionQuality: transition.quality,
      locality: localityQuality(raw.isLocal),
      dedupe: raw.dedupe || null,
      duplicateOf: raw.duplicateOf || null
    });
  }

  const active = filtered.filter((visit) => visit.dedupe !== "confirmed");
  const estimated = estimateDwellScenarios(active);
  const visits = [];
  const sessions = [];
  const daily = new Map();
  let session = null;
  let lastEnd = null;

  const ensureDay = (date, domain, startedAt, endedAt) => {
    const key = `${date}|${domain}`;
    let row = daily.get(key);
    if (!row) {
      row = {
        key,
        date,
        domain,
        seconds: 0,
        measuredSeconds: 0,
        estimatedSeconds: 0,
        hours: new Array(24).fill(0),
        visits: 0,
        liveVisits: 0,
        historyVisits: 0,
        firstSeen: startedAt,
        lastSeen: endedAt,
        source: "history",
        estimated: true
      };
      daily.set(key, row);
    }
    row.firstSeen = Math.min(row.firstSeen, startedAt);
    row.lastSeen = Math.max(row.lastSeen, endedAt);
    return row;
  };

  const sessionById = new Map();

  for (const item of estimated) {
    const startedAt = item.visitTime;
    const moderate = item.dwell.moderate;
    const endedAt = moderate != null ? startedAt + moderate : null;
    const seconds = moderate != null ? moderate / 1000 : 0;
    const id = visitIdFor(item);

    if (!session || (lastEnd != null && startedAt - lastEnd > sessionGapMs)) {
      session = {
        id: `hist-s-${id}`,
        startedAt,
        lastActivityAt: endedAt ?? startedAt,
        domains: {},
        visitCount: 0,
        knownDurationVisits: 0,
        confidenceSum: 0,
        confidenceCount: 0,
        source: "history",
        estimated: true
      };
      sessions.push(session);
      sessionById.set(session.id, session);
    }

    const durationConfidence = compositeConfidence({
      locality: item.locality,
      transition: item.transitionQuality,
      interval: item.intervalQuality
    });
    const confidence = {
      locality: item.locality,
      transition: item.transitionQuality,
      interval: item.intervalQuality,
      duration: durationConfidence
    };
    const visit = {
      id,
      sessionId: session.id,
      sourceVisitId: item.visitId != null ? String(item.visitId) : null,
      referringVisitId:
        item.referringVisitId != null ? String(item.referringVisitId) : null,
      transition: item.transition || null,
      isLocal: item.isLocal === true || item.isLocal === false ? item.isLocal : null,
      url: item.url,
      domain: item.domain,
      title: clampTitle(item.title || ""),
      startedAt,
      endedAt,
      flushedAt: endedAt,
      seconds,
      date: localDateKey(startedAt),
      hour: localHour(startedAt),
      weekday: localWeekday(startedAt),
      terminal: item.terminal,
      durationKnown: item.durationKnown,
      dwellMs: moderate,
      dwellLowMs: item.dwell.low,
      dwellLiberalMs: item.dwell.liberal,
      confidence,
      dedupe: item.dedupe,
      duplicateOf: item.duplicateOf,
      source: "history",
      estimated: true
    };
    visits.push(visit);

    session.lastActivityAt = Math.max(
      session.lastActivityAt,
      endedAt ?? startedAt
    );
    session.domains[item.domain] = (session.domains[item.domain] || 0) + seconds;
    session.visitCount += 1;
    if (item.durationKnown) {
      session.knownDurationVisits += 1;
      lastEnd = endedAt;
    }
    if (Number.isFinite(durationConfidence)) {
      session.confidenceSum += durationConfidence;
      session.confidenceCount += 1;
    }

    if (seconds > 0) {
      for (const chunk of splitSecondsByDateHour(startedAt, endedAt)) {
        const chunkRow = ensureDay(
          chunk.date,
          item.domain,
          startedAt,
          endedAt
        );
        chunkRow.seconds += chunk.seconds;
        chunkRow.estimatedSeconds += chunk.seconds;
        chunkRow.hours[chunk.hour] += chunk.seconds;
      }
    }
    const row = ensureDay(
      visit.date,
      item.domain,
      startedAt,
      endedAt ?? startedAt
    );
    row.visits += 1;
    row.historyVisits += 1;

    if (item.terminal) {
      stats.lowSeconds += 0;
      stats.moderateSeconds += 0;
      stats.liberalSeconds += item.dwell.liberal / 1000;
    } else {
      stats.lowSeconds += item.dwell.low / 1000;
      stats.moderateSeconds += item.dwell.moderate / 1000;
      stats.liberalSeconds += item.dwell.liberal / 1000;
    }
  }

  for (const raw of filtered) {
    if (raw.dedupe !== "confirmed") continue;
    stats.confirmedDuplicates += 1;
    visits.push({
      id: visitIdFor(raw),
      sessionId: null,
      sourceVisitId: raw.visitId != null ? String(raw.visitId) : null,
      referringVisitId:
        raw.referringVisitId != null ? String(raw.referringVisitId) : null,
      transition: raw.transition || null,
      isLocal: raw.isLocal === true || raw.isLocal === false ? raw.isLocal : null,
      url: raw.url,
      domain: raw.domain,
      title: clampTitle(raw.title || ""),
      startedAt: raw.visitTime,
      endedAt: null,
      flushedAt: null,
      seconds: 0,
      date: localDateKey(raw.visitTime),
      hour: localHour(raw.visitTime),
      weekday: localWeekday(raw.visitTime),
      terminal: false,
      durationKnown: false,
      dwellMs: null,
      confidence: null,
      dedupe: "confirmed",
      duplicateOf: raw.duplicateOf || null,
      source: "history",
      estimated: true
    });
  }

  for (const visit of visits) {
    if (visit.dedupe === "possible") stats.possibleDuplicates += 1;
  }

  const sessionRows = sessions.map((entry) => {
    const seconds = Object.values(entry.domains).reduce(
      (total, value) => total + value,
      0
    );
    return {
      id: entry.id,
      startedAt: entry.startedAt,
      endedAt: entry.lastActivityAt,
      seconds,
      measuredSeconds: 0,
      estimatedSeconds: seconds,
      domains: entry.domains,
      visitCount: entry.visitCount,
      durationConfidence:
        entry.confidenceCount > 0
          ? entry.confidenceSum / entry.confidenceCount
          : null,
      date: localDateKey(entry.startedAt),
      source: "history",
      estimated: true
    };
  });

  const dimensions = {
    locality: meanOf(filtered.map((visit) => visit.locality)),
    transition: meanOf(filtered.map((visit) => visit.transitionQuality)),
    interval: meanOf(estimated.map((visit) => visit.intervalQuality)),
    session: sessionQualityFor(sessionRows)
  };
  const duration = compositeConfidence(dimensions);

  stats.visits = visits.length;
  stats.aggregatedVisits = visits.length - stats.confirmedDuplicates;
  stats.sessions = sessionRows.length;
  stats.confidence = {
    dimensions,
    duration,
    label: confidenceLabel(duration)
  };

  return {
    visits,
    sessions: sessionRows,
    daily: [...daily.values()],
    stats
  };
}
