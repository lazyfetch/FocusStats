import {
  ALARM_CHECKPOINT,
  DEFAULT_SETTINGS,
  MAX_CHECKPOINT_DELTA_MS
} from "./constants.js";
import {
  beginVisit,
  checkpoint,
  closeActive,
  createState,
  groupChunksByDate,
  maybeFinalizeSession,
  sessionRecord
} from "./tracker-core.js";
import {
  getDaily,
  getSettings as dbGetSettings,
  getTrackerState,
  pruneRawData,
  putDaily,
  putSession,
  putVisit,
  saveTrackerState
} from "../shared/db.js";
import { clampTitle, localDateKey, normalizeUrl } from "./stats.js";
import { getImportStats, syncHistory } from "./history-sync.js";

const ALARM_HISTORY_SYNC = "focusstats-history-sync";

let settings = { ...DEFAULT_SETTINGS };
let state = createState();
let queue = Promise.resolve();

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch((err) => console.error("[FocusStats]", err));
  return run;
}

function handle(task) {
  return enqueue(async () => {
    await ready;
    await task();
  });
}

async function loadSettings() {
  const stored = await dbGetSettings();
  settings = { ...DEFAULT_SETTINGS, ...(stored || {}) };
  if (!Array.isArray(settings.excludedDomains)) settings.excludedDomains = [];
  state.paused = Boolean(settings.paused);
}

async function loadState() {
  const stored = await getTrackerState();
  if (stored && typeof stored === "object") {
    state = { ...createState(), ...stored };
  }
  state.paused = Boolean(settings.paused);
}

async function initBase() {
  await loadSettings();
  await loadState();
  try {
    await chrome.idle.setDetectionInterval(Math.max(15, settings.idleSeconds));
  } catch {}
}

const ready = enqueue(initBase);

async function applyChunks(domain, chunks, startedAt, endedAt, incrementVisit) {
  const startDate = localDateKey(startedAt);
  const grouped = groupChunksByDate(chunks, startDate, incrementVisit);

  for (const [date, data] of grouped) {
    const key = `${date}|${domain}`;
    const existing = await getDaily(key);
    const record = existing || {
      key,
      date,
      domain,
      seconds: 0,
      hours: new Array(24).fill(0),
      visits: 0,
      firstSeen: startedAt,
      lastSeen: endedAt
    };

    record.seconds = (record.seconds || 0) + (data.seconds || 0);
    const hours =
      record.hours && record.hours.length === 24
        ? record.hours
        : new Array(24).fill(0);
    for (let i = 0; i < 24; i += 1) {
      hours[i] = (hours[i] || 0) + (data.hours[i] || 0);
    }
    record.hours = hours;
    record.visits = (record.visits || 0) + (data.visits || 0);
    record.firstSeen = Math.min(record.firstSeen ?? startedAt, startedAt);
    record.lastSeen = Math.max(record.lastSeen ?? endedAt, endedAt);
    await putDaily(record);
  }
}

async function persist(cp) {
  if (!cp) return;

  if (cp.visit) {
    const visit = cp.visit;
    const endedAt = visit.endedAt ?? visit.flushedAt ?? visit.startedAt;
    const visitToSave = {
      ...visit,
      endedAt,
      seconds:
        visit.seconds ?? Math.max(0, (endedAt - visit.startedAt) / 1000)
    };
    await putVisit(visitToSave);

    const shouldApply =
      (cp.chunks && cp.chunks.length > 0) || cp.isFirstFlush;
    if (shouldApply) {
      await applyChunks(
        visit.domain,
        cp.chunks || [],
        visit.startedAt,
        endedAt,
        Boolean(cp.isFirstFlush)
      );
    }
  }

  if (cp.session) {
    await putSession(sessionRecord(cp.session));
  }
}

async function maybeFinalizeAndSave(now) {
  const fin = maybeFinalizeSession(state, now, settings);
  if (fin.session) {
    state = fin.state;
    await putSession(sessionRecord(fin.session));
  }
}

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARM_CHECKPOINT);
  if (!existing) {
    await chrome.alarms.create(ALARM_CHECKPOINT, {
      periodInMinutes: 1,
      delayInMinutes: 1
    });
  }
}

async function updateAlarm() {
  if (state.active) {
    await ensureAlarm();
  } else {
    await chrome.alarms.clear(ALARM_CHECKPOINT);
  }
}

async function stopTracking(now) {
  if (state.active) {
    const cp = closeActive(state, now);
    state = cp.state;
    await persist(cp);
  }
  await maybeFinalizeAndSave(now);
  await saveTrackerState(state);
  await updateAlarm();
}

async function syncToTab(tab, now, force) {
  if (!tab) {
    await stopTracking(now);
    return;
  }

  const normalized = normalizeUrl(tab.url || "");
  const same =
    state.active &&
    state.active.tabId === tab.id &&
    state.active.url === normalized;

  if (same && !force) {
    const title = clampTitle(tab.title || "");
    if (title && title !== state.active.title) {
      state.active = { ...state.active, title };
      await saveTrackerState(state);
    }
    await ensureAlarm();
    return;
  }

  if (state.active) {
    const cp = closeActive(state, now);
    state = cp.state;
    await persist(cp);
  }

  const res = beginVisit(state, tab, now, settings, {
    visitId: crypto.randomUUID(),
    sessionId: crypto.randomUUID()
  });
  state = res.state;

  await maybeFinalizeAndSave(now);
  await saveTrackerState(state);
  await updateAlarm();
}

function tabIsAudible(tab) {
  return Boolean(tab && tab.audible && !tab.mutedInfo?.muted);
}

function envIsActive(env) {
  return env.idle === "active" || tabIsAudible(env.tab);
}

async function getEnvironment() {
  let idle = "active";
  try {
    idle = await chrome.idle.queryState(Math.max(15, settings.idleSeconds));
  } catch {}

  let win = null;
  try {
    win = await chrome.windows.getLastFocused();
  } catch {}

  const focused = Boolean(win && win.focused);
  let tab = null;
  if (win) {
    try {
      const tabs = await chrome.tabs.query({ active: true, windowId: win.id });
      tab = tabs[0] || null;
    } catch {}
  }

  return { idle, focused, tab };
}

async function reconcile({ force = false } = {}) {
  const env = await getEnvironment();
  const now = Date.now();
  const active = envIsActive(env);
  state.focused = env.focused;
  state.idle = active ? "active" : env.idle;

  if (!env.focused || !active || settings.paused || !env.tab) {
    await stopTracking(now);
    return;
  }

  await syncToTab(env.tab, now, force);
}

async function finalizeStaleState() {
  if (state.active) {
    const at = state.active.flushedAt || state.active.startedAt;
    const cp = closeActive(state, at);
    state = cp.state;
    await persist(cp);
  }

  if (state.session) {
    await putSession(sessionRecord(state.session));
    state = { ...state, session: null };
  }

  await saveTrackerState(state);
}

async function handleAlarm() {
  if (!state.active) {
    await chrome.alarms.clear(ALARM_CHECKPOINT);
    return;
  }

  const now = Date.now();
  const gap = now - state.active.flushedAt;

  if (gap > MAX_CHECKPOINT_DELTA_MS) {
    const cp = closeActive(state, state.active.flushedAt);
    state = cp.state;
    await persist(cp);
    await maybeFinalizeAndSave(now);
    await saveTrackerState(state);
    await reconcile({ force: true });
    return;
  }

  const env = await getEnvironment();
  if (!env.focused || !envIsActive(env) || settings.paused) {
    await stopTracking(now);
    return;
  }

  const cp = checkpoint(state, now);
  state = cp.state;
  await persist(cp);
  await maybeFinalizeAndSave(now);
  await saveTrackerState(state);
  await updateAlarm();
}

async function handleTabActivated(info) {
  const now = Date.now();
  let win = null;
  try {
    win = await chrome.windows.get(info.windowId);
  } catch {}

  const focused = Boolean(win && win.focused);
  let idle = "active";
  try {
    idle = await chrome.idle.queryState(Math.max(15, settings.idleSeconds));
  } catch {}

  let tab = null;
  try {
    tab = await chrome.tabs.get(info.tabId);
  } catch {}

  const active = idle === "active" || tabIsAudible(tab);
  state.focused = focused;
  state.idle = active ? "active" : idle;

  if (!focused || !active || settings.paused || !tab) {
    await stopTracking(now);
    return;
  }

  await syncToTab(tab, now, false);
}

async function handleTabUpdated(tabId, changeInfo, tab) {
  if (settings.paused) return;

  if (changeInfo.url) {
    const now = Date.now();
    const env = await getEnvironment();
    const active = envIsActive(env);
    const isActiveTab = Boolean(env.tab && env.tab.id === tabId);

    if (!env.focused || !active || !isActiveTab) {
      if (
        state.active &&
        state.active.tabId === tabId &&
        (!env.focused || !active)
      ) {
        await stopTracking(now);
      }
      return;
    }

    state.focused = true;
    state.idle = "active";
    await syncToTab(tab, now, true);
    return;
  }

  if (changeInfo.audible !== undefined || changeInfo.mutedInfo !== undefined) {
    if (tab.active) await reconcile({ force: false });
    return;
  }

  if (!state.active || state.active.tabId !== tabId) return;

  if (changeInfo.title || changeInfo.status === "complete") {
    const title = clampTitle(tab.title || "");
    if (title && title !== state.active.title) {
      state.active = { ...state.active, title };
      await saveTrackerState(state);
    }
  }
}

async function handleFocus(windowId) {
  const now = Date.now();
  let idle = "active";
  try {
    idle = await chrome.idle.queryState(Math.max(15, settings.idleSeconds));
  } catch {}

  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    state.focused = false;
    state.idle = idle;
    await stopTracking(now);
    return;
  }

  let win = null;
  try {
    win = await chrome.windows.get(windowId);
  } catch {}

  const focused = Boolean(win && win.focused);
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ active: true, windowId });
  } catch {}
  const tab = tabs[0] || null;
  const active = idle === "active" || tabIsAudible(tab);

  state.focused = focused;
  state.idle = active ? "active" : idle;

  if (!focused || !active || settings.paused || !tab) {
    await stopTracking(now);
    return;
  }

  await syncToTab(tab, now, true);
}

async function handleIdle(idleState) {
  const now = Date.now();
  let win = null;
  try {
    win = await chrome.windows.getLastFocused();
  } catch {}

  const focused = Boolean(win && win.focused);
  let tabs = [];
  if (win) {
    try {
      tabs = await chrome.tabs.query({ active: true, windowId: win.id });
    } catch {}
  }
  const tab = tabs[0] || null;
  const active = idleState === "active" || tabIsAudible(tab);

  state.focused = focused;
  state.idle = active ? "active" : idleState;

  if (!focused || !active || settings.paused || !tab) {
    await stopTracking(now);
    return;
  }

  await syncToTab(tab, now, false);
}

async function handleTabRemoved(tabId) {
  if (!state.active || state.active.tabId !== tabId) return;
  await stopTracking(Date.now());
}

async function openDashboard() {
  const url = chrome.runtime.getURL("dashboard/dashboard.html");
  try {
    const tabs = await chrome.tabs.query({});
    const existing = tabs.find((tab) => tab.url === url);
    if (existing) {
      await chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId != null) {
        await chrome.windows.update(existing.windowId, { focused: true });
      }
      return;
    }
  } catch {}
  await chrome.tabs.create({ url });
}

// History sync runs outside the tracker queue so a long import never delays
// live tracking. It is guarded by a Web Lock shared with the dashboard.
async function autoSyncHistory({ force = false } = {}) {
  await ready;
  const previous = await getImportStats();
  // Never read history until the user has opted in through the dashboard.
  if (!previous && !force) return;
  if (!force && previous && Date.now() - (previous.at || 0) < 10 * 60000) return;
  try {
    await syncHistory({
      mode: previous ? "incremental" : "full",
      days: settings.historyImportDays || 365,
      settings
    });
  } catch (err) {
    console.error("[FocusStats] history sync failed", err);
  }
}

async function ensureHistoryAlarm() {
  const existing = await chrome.alarms.get(ALARM_HISTORY_SYNC);
  if (!existing) {
    await chrome.alarms.create(ALARM_HISTORY_SYNC, {
      periodInMinutes: 60,
      delayInMinutes: 5
    });
  }
}

chrome.runtime.onStartup.addListener(() => {
  ensureHistoryAlarm().catch(() => {});
  autoSyncHistory();
});

chrome.runtime.onStartup.addListener(() =>
  handle(async () => {
    await finalizeStaleState();
    if (settings.retentionDays > 0) {
      try {
        await pruneRawData(
          Date.now() - settings.retentionDays * 86400000
        );
      } catch {}
    }
    await reconcile({ force: false });
  })
);

chrome.runtime.onInstalled.addListener((details) => {
  ensureHistoryAlarm().catch(() => {});
  // First run: open the dashboard, which offers the history import.
  if (details && details.reason === "install") {
    openDashboard().catch((err) => console.error("[FocusStats]", err));
  }
});

chrome.runtime.onInstalled.addListener(() =>
  handle(async () => {
    if (settings.retentionDays > 0) {
      try {
        await pruneRawData(
          Date.now() - settings.retentionDays * 86400000
        );
      } catch {}
    }
    await reconcile({ force: false });
  })
);

chrome.tabs.onActivated.addListener((info) =>
  handle(() => handleTabActivated(info))
);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (
    !changeInfo.url &&
    changeInfo.status !== "complete" &&
    !changeInfo.title &&
    changeInfo.audible === undefined &&
    changeInfo.mutedInfo === undefined
  ) {
    return;
  }
  handle(() => handleTabUpdated(tabId, changeInfo, tab));
});

chrome.tabs.onRemoved.addListener((tabId) =>
  handle(() => handleTabRemoved(tabId))
);

chrome.windows.onFocusChanged.addListener((windowId) =>
  handle(() => handleFocus(windowId))
);

chrome.idle.onStateChanged.addListener((idleState) =>
  handle(() => handleIdle(idleState))
);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_HISTORY_SYNC) {
    autoSyncHistory();
    return;
  }
  if (alarm.name !== ALARM_CHECKPOINT) return;
  handle(handleAlarm);
});

chrome.action.onClicked.addListener(() => {
  openDashboard().catch((err) => console.error("[FocusStats]", err));
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "FOCUSSTATS_SETTINGS_UPDATED") {
    handle(async () => {
      await loadSettings();
      try {
        await chrome.idle.setDetectionInterval(
          Math.max(15, settings.idleSeconds)
        );
      } catch {}
      if (settings.retentionDays > 0) {
        try {
          await pruneRawData(
            Date.now() - settings.retentionDays * 86400000
          );
        } catch {}
      }
      if (settings.paused) {
        await stopTracking(Date.now());
      } else {
        await reconcile({ force: true });
      }
    })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === "FOCUSSTATS_SYNC_HISTORY") {
    autoSyncHistory({ force: true })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === "FOCUSSTATS_RESET") {
    handle(async () => {
      const now = Date.now();
      if (state.active) {
        const cp = closeActive(state, now);
        state = cp.state;
        await persist(cp);
      }
      if (state.session) {
        await putSession(sessionRecord(state.session));
      }
      state = createState();
      state.paused = Boolean(settings.paused);
      await saveTrackerState(state);
      await chrome.alarms.clear(ALARM_CHECKPOINT);
      await reconcile({ force: true });
    })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  return false;
});
