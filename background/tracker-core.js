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

export function createState() {
  return {
    active: null,
    session: null,
    lastVisitEndedAt: null,
    paused: false,
    focused: true,
    idle: "active"
  };
}

export function canTrack(state, settings) {
  return Boolean(
    state.focused &&
      state.idle === "active" &&
      !state.paused &&
      !settings.paused
  );
}

export function addDomainSeconds(domains, domain, seconds) {
  const next = { ...(domains || {}) };
  next[domain] = (next[domain] || 0) + seconds;
  return next;
}

export function beginVisit(state, tab, now, settings, ids) {
  const url = normalizeUrl(tab.url || "");
  const domain = domainFromUrl(url);
  if (
    !isTrackableUrl(url) ||
    !canTrack(state, settings) ||
    isExcludedDomain(domain, settings.excludedDomains)
  ) {
    return { state, started: false };
  }

  const gapMs = Math.max(1, settings.sessionGapMinutes) * 60000;
  let session = state.session;
  if (
    !session ||
    (state.lastVisitEndedAt != null && now - state.lastVisitEndedAt > gapMs)
  ) {
    session = {
      id: ids.sessionId,
      startedAt: now,
      lastActivityAt: now,
      domains: {},
      visitCount: 0
    };
  }

  session = {
    ...session,
    visitCount: session.visitCount + 1,
    lastActivityAt: now
  };

  const active = {
    id: ids.visitId,
    sessionId: session.id,
    tabId: tab.id,
    windowId: tab.windowId,
    url,
    domain,
    title: clampTitle(tab.title || ""),
    startedAt: now,
    flushedAt: now,
    seconds: 0,
    date: localDateKey(now),
    hour: localHour(now),
    weekday: localWeekday(now)
  };

  return {
    state: { ...state, active, session },
    started: true
  };
}

export function checkpoint(state, now) {
  const active = state.active;
  if (!active) {
    return {
      state,
      visit: null,
      chunks: [],
      session: null,
      isFirstFlush: false,
      deltaSeconds: 0
    };
  }

  if (now <= active.flushedAt) {
    return {
      state,
      visit: active,
      chunks: [],
      session: state.session,
      isFirstFlush: false,
      deltaSeconds: 0
    };
  }

  const chunks = splitSecondsByDateHour(active.flushedAt, now);
  const deltaSeconds = (now - active.flushedAt) / 1000;
  const isFirstFlush = active.flushedAt === active.startedAt;

  const visit = {
    ...active,
    endedAt: now,
    seconds: (now - active.startedAt) / 1000,
    flushedAt: now
  };

  let session = state.session;
  if (session) {
    session = {
      ...session,
      lastActivityAt: now,
      domains: addDomainSeconds(session.domains, active.domain, deltaSeconds)
    };
  }

  return {
    state: { ...state, active: visit, session },
    visit,
    chunks,
    session,
    isFirstFlush,
    deltaSeconds
  };
}

export function closeActive(state, now) {
  if (!state.active) {
    return {
      state,
      visit: null,
      chunks: [],
      session: null,
      isFirstFlush: false,
      deltaSeconds: 0,
      closed: false
    };
  }

  const cp = checkpoint(state, now);
  const safeNow = Math.max(now, cp.visit ? cp.visit.startedAt : now);
  const visit = cp.visit
    ? {
        ...cp.visit,
        endedAt: safeNow,
        seconds: Math.max(0, (safeNow - cp.visit.startedAt) / 1000)
      }
    : null;

  return {
    state: { ...cp.state, active: null, lastVisitEndedAt: now },
    visit,
    chunks: cp.chunks,
    session: cp.session,
    isFirstFlush: cp.isFirstFlush,
    deltaSeconds: cp.deltaSeconds,
    closed: true
  };
}

export function maybeFinalizeSession(state, now, settings) {
  if (!state.session || state.active) {
    return { state, session: null };
  }
  const gapMs = Math.max(1, settings.sessionGapMinutes) * 60000;
  const last = state.lastVisitEndedAt ?? state.session.lastActivityAt;
  if (now - last > gapMs) {
    return { state: { ...state, session: null }, session: state.session };
  }
  return { state, session: null };
}

export function sessionRecord(session) {
  const endedAt = session.lastActivityAt;
  const domains = session.domains || {};
  const activeSeconds = Object.values(domains).reduce(
    (total, seconds) => total + (Number(seconds) || 0),
    0
  );
  return {
    id: session.id,
    startedAt: session.startedAt,
    endedAt,
    seconds: Math.max(0, activeSeconds),
    domains,
    visitCount: session.visitCount || 0,
    date: localDateKey(session.startedAt)
  };
}

export function groupChunksByDate(chunks, visitStartDate, incrementVisit) {
  const byDate = new Map();
  const ensure = (date) => {
    if (!byDate.has(date)) {
      byDate.set(date, {
        seconds: 0,
        hours: new Array(24).fill(0),
        visits: 0
      });
    }
    return byDate.get(date);
  };

  for (const chunk of chunks || []) {
    const entry = ensure(chunk.date);
    entry.seconds += chunk.seconds;
    entry.hours[chunk.hour] += chunk.seconds;
  }

  if (incrementVisit && visitStartDate) {
    ensure(visitStartDate).visits += 1;
  }

  return byDate;
}
