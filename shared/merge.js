import { normalizeUrl } from "../background/stats.js";

function number(value) {
  return Number.isFinite(value) ? value : 0;
}

export function reconcileVisits({
  liveVisits = [],
  historyVisits = [],
  windowMs = 60000
} = {}) {
  const liveByUrl = new Map();
  liveVisits.forEach((visit, index) => {
    const key = normalizeUrl(visit.url || "");
    if (!liveByUrl.has(key)) liveByUrl.set(key, []);
    liveByUrl.get(key).push({ visit, index, id: visit.id ?? `live-${index}` });
  });

  const candidates = historyVisits.map((visit) => {
    const key = normalizeUrl(visit.url || "");
    const pool = liveByUrl.get(key) || [];
    return pool.filter(
      (entry) =>
        Math.abs(number(entry.visit.startedAt) - number(visit.visitTime)) <=
        windowMs
    );
  });

  const liveCandidateCounts = new Map();
  for (const list of candidates) {
    for (const entry of list) {
      liveCandidateCounts.set(
        entry.id,
        (liveCandidateCounts.get(entry.id) || 0) + 1
      );
    }
  }

  let confirmed = 0;
  let possible = 0;
  const reconciled = historyVisits.map((visit, index) => {
    const list = candidates[index];
    if (!list.length) return { ...visit };
    if (list.length === 1 && liveCandidateCounts.get(list[0].id) === 1) {
      confirmed += 1;
      return {
        ...visit,
        dedupe: "confirmed",
        duplicateOf: list[0].id
      };
    }
    possible += 1;
    return {
      ...visit,
      dedupe: "possible",
      duplicateOf: null
    };
  });

  return { historyVisits: reconciled, confirmed, possible };
}

export function mergeDailyRows({
  liveRows = [],
  historyRows = [],
  includeHistory = true
} = {}) {
  const map = new Map();

  const ensure = (row) => {
    const key = row.key || `${row.date}|${row.domain}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        date: row.date,
        domain: row.domain,
        measuredSeconds: 0,
        estimatedSeconds: 0,
        seconds: 0,
        liveVisits: 0,
        historyVisits: 0,
        visits: 0,
        measuredHours: new Array(24).fill(0),
        estimatedHours: new Array(24).fill(0),
        hours: new Array(24).fill(0),
        firstSeen: row.firstSeen ?? null,
        lastSeen: row.lastSeen ?? null,
        isPartiallyEstimated: false,
        estimatedShare: 0
      };
      map.set(key, entry);
    }
    if (row.firstSeen != null) {
      entry.firstSeen =
        entry.firstSeen == null
          ? row.firstSeen
          : Math.min(entry.firstSeen, row.firstSeen);
    }
    if (row.lastSeen != null) {
      entry.lastSeen =
        entry.lastSeen == null
          ? row.lastSeen
          : Math.max(entry.lastSeen, row.lastSeen);
    }
    return entry;
  };

  for (const row of liveRows) {
    const entry = ensure(row);
    const seconds = number(row.measuredSeconds ?? row.seconds);
    const visits = number(row.liveVisits ?? row.visits);
    entry.measuredSeconds += seconds;
    entry.liveVisits += visits;
    for (let hour = 0; hour < 24; hour += 1) {
      const value = number(row.hours?.[hour]);
      entry.measuredHours[hour] += value;
      entry.hours[hour] += value;
    }
  }

  if (includeHistory) {
    for (const row of historyRows) {
      const entry = ensure(row);
      const seconds = number(row.estimatedSeconds ?? row.seconds);
      const visits = number(row.historyVisits ?? row.visits);
      entry.estimatedSeconds += seconds;
      entry.historyVisits += visits;
      for (let hour = 0; hour < 24; hour += 1) {
        const value = number(row.hours?.[hour]);
        entry.estimatedHours[hour] += value;
        entry.hours[hour] += value;
      }
    }
  }

  return [...map.values()].map((entry) => {
    entry.seconds = entry.measuredSeconds + entry.estimatedSeconds;
    entry.visits = entry.liveVisits + entry.historyVisits;
    entry.isPartiallyEstimated =
      entry.measuredSeconds > 0 && entry.estimatedSeconds > 0;
    entry.estimatedShare = entry.seconds
      ? entry.estimatedSeconds / entry.seconds
      : 0;
    return entry;
  });
}

export function mergeSessionLists({
  liveSessions = [],
  historySessions = [],
  includeHistory = true
} = {}) {
  const rows = [];

  for (const session of liveSessions) {
    const measured = number(session.measuredSeconds ?? session.seconds);
    rows.push({
      ...session,
      source: session.source || "live",
      measuredSeconds: measured,
      estimatedSeconds: 0,
      seconds: measured
    });
  }

  if (includeHistory) {
    for (const session of historySessions) {
      const estimated = number(session.estimatedSeconds ?? session.seconds);
      rows.push({
        ...session,
        source: "history",
        measuredSeconds: 0,
        estimatedSeconds: estimated,
        seconds: estimated
      });
    }
  }

  return rows.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
}

export function mergeVisitLists({
  liveVisits = [],
  historyVisits = [],
  includeHistory = true,
  includeConfirmed = false
} = {}) {
  const rows = [];

  for (const visit of liveVisits) {
    const measured = number(visit.measuredSeconds ?? visit.seconds);
    rows.push({
      ...visit,
      source: visit.source || "live",
      measuredSeconds: measured,
      estimatedSeconds: 0,
      seconds: measured
    });
  }

  if (includeHistory) {
    for (const visit of historyVisits) {
      if (!includeConfirmed && visit.dedupe === "confirmed") continue;
      const estimated = number(visit.estimatedSeconds ?? visit.seconds);
      rows.push({
        ...visit,
        source: "history",
        measuredSeconds: 0,
        estimatedSeconds: estimated,
        seconds: estimated
      });
    }
  }

  return rows.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
}
