import {
  localDateKey,
  localHour,
  localWeekday
} from "../background/stats.js";

function number(value) {
  return Number.isFinite(value) ? value : 0;
}

function emptyHours() {
  return new Array(24).fill(0);
}

function addHours(target, source) {
  for (let hour = 0; hour < 24; hour += 1) {
    target[hour] += number(source?.[hour]);
  }
}

function hourSplit(row) {
  const measured = row.measuredHours;
  const estimated = row.estimatedHours;
  if (measured || estimated) {
    return {
      measured: measured || emptyHours(),
      estimated: estimated || emptyHours()
    };
  }

  const total = number(row.measuredSeconds) + number(row.estimatedSeconds);
  const measuredShare = total ? number(row.measuredSeconds) / total : 0;
  const estimatedShare = total ? number(row.estimatedSeconds) / total : 0;
  const measuredHours = emptyHours();
  const estimatedHours = emptyHours();
  for (let hour = 0; hour < 24; hour += 1) {
    const value = number(row.hours?.[hour]);
    measuredHours[hour] = value * measuredShare;
    estimatedHours[hour] = value * estimatedShare;
  }
  return { measured: measuredHours, estimated: estimatedHours };
}

export function buildDailyFeatures(rows = []) {
  const map = new Map();

  for (const row of rows) {
    let entry = map.get(row.date);
    if (!entry) {
      entry = {
        date: row.date,
        measuredSeconds: 0,
        estimatedSeconds: 0,
        seconds: 0,
        liveVisits: 0,
        historyVisits: 0,
        visits: 0,
        uniqueDomains: new Set(),
        measuredHours: emptyHours(),
        estimatedHours: emptyHours(),
        hours: emptyHours(),
        isPartiallyEstimated: false,
        estimatedShare: 0
      };
      map.set(row.date, entry);
    }

    entry.measuredSeconds += number(row.measuredSeconds);
    entry.estimatedSeconds += number(row.estimatedSeconds);
    entry.liveVisits += number(row.liveVisits);
    entry.historyVisits += number(row.historyVisits);
    entry.uniqueDomains.add(row.domain);
    addHours(entry.measuredHours, row.measuredHours);
    addHours(entry.estimatedHours, row.estimatedHours);
    addHours(entry.hours, row.hours);
  }

  return [...map.values()]
    .map((entry) => {
      entry.seconds = entry.measuredSeconds + entry.estimatedSeconds;
      entry.visits = entry.liveVisits + entry.historyVisits;
      entry.uniqueDomains = entry.uniqueDomains.size;
      entry.isPartiallyEstimated =
        entry.measuredSeconds > 0 && entry.estimatedSeconds > 0;
      entry.estimatedShare = entry.seconds
        ? entry.estimatedSeconds / entry.seconds
        : 0;
      return entry;
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function buildDomainFeatures(rows = []) {
  const map = new Map();

  for (const row of rows) {
    let entry = map.get(row.domain);
    if (!entry) {
      entry = {
        domain: row.domain,
        measuredSeconds: 0,
        estimatedSeconds: 0,
        seconds: 0,
        liveVisits: 0,
        historyVisits: 0,
        visits: 0,
        hours: emptyHours(),
        measuredHours: emptyHours(),
        estimatedHours: emptyHours(),
        days: new Map(),
        firstSeen: row.firstSeen ?? null,
        lastSeen: row.lastSeen ?? null,
        isPartiallyEstimated: false,
        estimatedShare: 0
      };
      map.set(row.domain, entry);
    }

    entry.measuredSeconds += number(row.measuredSeconds);
    entry.estimatedSeconds += number(row.estimatedSeconds);
    entry.liveVisits += number(row.liveVisits);
    entry.historyVisits += number(row.historyVisits);
    addHours(entry.hours, row.hours);
    addHours(entry.measuredHours, row.measuredHours);
    addHours(entry.estimatedHours, row.estimatedHours);
    entry.days.set(
      row.date,
      (entry.days.get(row.date) || 0) +
        number(row.measuredSeconds) +
        number(row.estimatedSeconds)
    );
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
  }

  return [...map.values()].map((entry) => {
    entry.seconds = entry.measuredSeconds + entry.estimatedSeconds;
    entry.visits = entry.liveVisits + entry.historyVisits;
    entry.activeDays = [...entry.days.values()].filter((value) => value > 0)
      .length;
    entry.isPartiallyEstimated =
      entry.measuredSeconds > 0 && entry.estimatedSeconds > 0;
    entry.estimatedShare = entry.seconds
      ? entry.estimatedSeconds / entry.seconds
      : 0;
    return entry;
  });
}

export function buildTemporalFeatures(rows = []) {
  const measured = Array.from({ length: 7 }, () => emptyHours());
  const estimated = Array.from({ length: 7 }, () => emptyHours());
  const combined = Array.from({ length: 7 }, () => emptyHours());

  for (const row of rows) {
    const weekday = localWeekday(new Date(`${row.date}T12:00:00`).getTime());
    const split = hourSplit(row);
    for (let hour = 0; hour < 24; hour += 1) {
      measured[weekday][hour] += number(split.measured[hour]);
      estimated[weekday][hour] += number(split.estimated[hour]);
      combined[weekday][hour] += number(row.hours?.[hour]);
    }
  }

  const weekdayMeasured = measured.map((hours) =>
    hours.reduce((total, value) => total + value, 0)
  );
  const weekdayEstimated = estimated.map((hours) =>
    hours.reduce((total, value) => total + value, 0)
  );
  const hourMeasured = emptyHours();
  const hourEstimated = emptyHours();
  for (let weekday = 0; weekday < 7; weekday += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      hourMeasured[hour] += measured[weekday][hour];
      hourEstimated[hour] += estimated[weekday][hour];
    }
  }

  return {
    measured,
    estimated,
    combined,
    weekdayMeasured,
    weekdayEstimated,
    hourMeasured,
    hourEstimated
  };
}

export function buildSessionFeatures(sessions = [], visits = []) {
  const visitsBySession = new Map();
  for (const visit of visits) {
    if (!visit.sessionId) continue;
    if (!visitsBySession.has(visit.sessionId)) {
      visitsBySession.set(visit.sessionId, []);
    }
    visitsBySession.get(visit.sessionId).push(visit);
  }

  return sessions.map((session) => {
    const sessionVisits = (visitsBySession.get(session.id) || []).sort(
      (a, b) => (a.startedAt || 0) - (b.startedAt || 0)
    );
    const domains = new Map();
    let domainSwitches = 0;
    let previousDomain = null;
    for (const visit of sessionVisits) {
      domains.set(visit.domain, (domains.get(visit.domain) || 0) + number(visit.seconds));
      if (previousDomain && visit.domain !== previousDomain) {
        domainSwitches += 1;
      }
      previousDomain = visit.domain;
    }

    const measuredSeconds = number(session.measuredSeconds);
    const estimatedSeconds = number(session.estimatedSeconds);
    const confidenceValues = sessionVisits
      .map((visit) => visit.confidence?.duration)
      .filter((value) => Number.isFinite(value));
    const durationConfidence = Number.isFinite(session.durationConfidence)
      ? session.durationConfidence
      : confidenceValues.length
      ? confidenceValues.reduce((total, value) => total + value, 0) /
        confidenceValues.length
      : estimatedSeconds > 0
      ? null
      : 1;

    return {
      sessionId: session.id,
      date: session.date || localDateKey(session.startedAt),
      startHour: localHour(session.startedAt),
      dayOfWeek: localWeekday(session.startedAt),
      totalVisits: number(session.visitCount ?? sessionVisits.length),
      uniqueDomains: domains.size,
      domainSwitches,
      domainDistribution: Object.fromEntries(domains),
      measuredSeconds,
      estimatedSeconds,
      seconds: measuredSeconds + estimatedSeconds,
      durationConfidence,
      isEstimated: estimatedSeconds > 0
    };
  });
}

export function buildFeatureSet({ daily = [], sessions = [], visits = [] } = {}) {
  return {
    daily: buildDailyFeatures(daily),
    domains: buildDomainFeatures(daily),
    temporal: buildTemporalFeatures(daily),
    sessions: buildSessionFeatures(sessions, visits)
  };
}
