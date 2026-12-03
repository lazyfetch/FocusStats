import {
  clearAllData,
  clearRawData,
  exportAll,
  getAllDaily,
  getAllHistoryDaily,
  getAllHistorySessions,
  getAllVisits,
  getDailyByDomain,
  getDailyRange,
  getHistoryDailyByDomain,
  getHistoryDailyRange,
  getHistorySessionsRange,
  getHistoryVisitsByDomainRange,
  getLiveDataSummary,
  getSessionsRange,
  getSettings,
  getVisitsByDomainRange,
  replaceAllData,
  saveSettings
} from "../shared/db.js";
import {
  mergeDailyRows,
  mergeSessionLists,
  mergeVisitLists
} from "../shared/merge.js";
import {
  buildDailyFeatures,
  buildDomainFeatures
} from "../shared/features.js";
import {
  clearImportedHistory,
  getImportStats,
  importHistory
} from "./history-import.js";
import {
  addDays,
  dateKeyToDate,
  escapeHtml,
  formatBytes,
  formatDateShort,
  formatDateTime,
  formatDuration,
  formatPercent,
  localDateKey,
  startOfDay,
  startOfWeek
} from "../shared/format.js";
import {
  renderBars,
  renderColumns,
  renderDonut,
  renderForecast,
  renderCalendar,
  renderLineChart,
  renderRing,
  resetChartTheme,
  renderSleepChart,
  renderSparkline
} from "./charts.js";
import {
  buildInsights,
  clockLabel,
  hourLabel
} from "../shared/insights.js";
import { categorize, categoryMeta } from "../shared/categories.js";
import {
  getAllHistoryVisits as dbGetAllHistoryVisits,
  getAllSessions as dbGetAllSessions
} from "../shared/db.js";
import {
  getSyncStatus,
  historyAvailable,
  SYNC_STALE_MS
} from "./history-import.js";

const DEFAULT_SETTINGS = {
  idleSeconds: 60,
  sessionGapMinutes: 5,
  excludedDomains: [],
  retentionDays: 0,
  paused: false,
  includeHistory: true,
  historyImportDays: 365
};

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const VIEW_META = {
  overview: { number: "01", title: "Overview" },
  sites: { number: "02", title: "Sites" },
  rhythm: { number: "03", title: "Rhythm" },
  insights: { number: "04", title: "Insights" },
  habits: { number: "05", title: "Habits" },
  settings: { number: "06", title: "Settings & data" }
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  view: "overview",
  range: "7d",
  customStart: "",
  customEnd: "",
  settings: { ...DEFAULT_SETTINGS },
  liveDaily: [],
  liveSessions: [],
  livePrevDaily: [],
  livePrevSessions: [],
  historyDaily: [],
  historySessions: [],
  historyPrevDaily: [],
  historyPrevSessions: [],
  historyMeta: null,
  includeHistory: false,
  daily: [],
  sessions: [],
  prevDaily: [],
  prevSessions: [],
  rangeInfo: null,
  siteFilter: "",
  siteSort: "time",
  importing: false,
  syncing: false,
  insights: null,
  insightsStamp: 0,
  loading: false
};

function sum(items, selector) {
  let total = 0;
  for (const item of items) total += selector(item) || 0;
  return total;
}

function cardHtml(card) {
  return `<div class="card"><div class="label">${escapeHtml(
    card.label
  )}</div><div class="value">${escapeHtml(card.value)}</div><div class="hint">${escapeHtml(
    card.hint
  )}</div></div>`;
}

function applyTheme(theme, persist = true) {
  document.documentElement.dataset.theme = theme;
  if (persist) {
    try {
      localStorage.setItem("focusstats-theme", theme);
    } catch {}
  }
  const next = theme === "light" ? "dark" : "light";
  const button = $("#theme-toggle");
  if (button) {
    button.title = `Switch to ${next} mode`;
    button.setAttribute("aria-label", `Switch to ${next} mode`);
  }
  resetChartTheme();
}

async function init() {
  state.settings = { ...DEFAULT_SETTINGS, ...(await getSettings()) };
  if (!Array.isArray(state.settings.excludedDomains)) {
    state.settings.excludedDomains = [];
  }
  state.historyMeta = await getImportStats();
  state.includeHistory =
    Boolean(state.historyMeta) && state.settings.includeHistory !== false;
  state.settings.includeHistory = state.includeHistory;

  const now = Date.now();
  state.customStart = localDateKey(addDays(startOfDay(now), -6));
  state.customEnd = localDateKey(now);
  $("#custom-start").value = state.customStart;
  $("#custom-end").value = state.customEnd;

  applyTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark", false);
  $("#theme-toggle").addEventListener("click", () => {
    applyTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
    renderAll();
  });

  bindEvents();
  fillSettingsForm();
  syncHistoryControls();
  renderHistoryPanel();
  await refresh();
  updateStorageUsage();
  startHistorySync();
}

function bindEvents() {
  $$(".nav button[data-view]").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });

  $$("[data-goto]").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.goto));
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-goto]");
    if (button) setView(button.dataset.goto);
  });

  const home = $("#brand-home");
  home.addEventListener("click", () => setView("overview"));
  home.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setView("overview");
    }
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-import]")) openImportDialog();
  });

  $("#range-select").addEventListener("change", onRangeChange);
  $("#custom-start").addEventListener("change", onCustomChange);
  $("#custom-end").addEventListener("change", onCustomChange);
  $("#refresh-btn").addEventListener("click", () => refresh());

  $("#site-search").addEventListener("input", (event) => {
    state.siteFilter = event.target.value;
    renderSites();
  });

  $("#site-sort").addEventListener("change", (event) => {
    state.siteSort = event.target.value;
    renderSites();
  });

  $("#include-history").addEventListener("change", onIncludeHistoryChange);
  $("#history-import").addEventListener("click", onImportHistory);
  $("#history-clear").addEventListener("click", onClearHistory);

  $("#settings-form").addEventListener("submit", onSaveSettings);
  $("#export-json").addEventListener("click", exportJSON);
  $("#restore-json").addEventListener("click", () => $("#restore-file").click());
  $("#restore-file").addEventListener("change", restoreJSON);
  $("#export-visits-csv").addEventListener("click", exportVisitsCSV);
  $("#export-daily-csv").addEventListener("click", exportDailyCSV);
  $("#clear-raw").addEventListener("click", clearRaw);
  $("#clear-all").addEventListener("click", clearAll);

  $("#sites-groups").addEventListener("click", onSitesClick);
  $("#modal-root").addEventListener("click", onModalClick);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  window.addEventListener("focus", () => refresh());
}

function setView(view) {
  state.view = view;
  $$(".nav button[data-view]").forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  $$(".view").forEach((section) => {
    section.hidden = section.id !== `view-${view}`;
  });

  const meta = VIEW_META[view] || { number: "00", title: "FocusStats" };
  $("#view-title").textContent = meta.title;
  $("#view-kicker").textContent = `${meta.number} \u2014 ${meta.title}`;

  if (view === "settings") {
    fillSettingsForm();
    syncHistoryControls();
    renderHistoryPanel();
    updateStorageUsage();
  }
  if (view === "insights" || view === "habits" || view === "rhythm") {
    renderInsightViews();
  }
}

function onRangeChange(event) {
  state.range = event.target.value;
  const custom = state.range === "custom";
  $("#custom-range").hidden = !custom;
  if (custom) {
    if (state.customStart && state.customEnd) refresh();
    return;
  }
  refresh();
}

function onCustomChange() {
  state.customStart = $("#custom-start").value;
  state.customEnd = $("#custom-end").value;
  if (state.range === "custom" && state.customStart && state.customEnd) {
    refresh();
  }
}

function getRange() {
  const now = Date.now();
  const todayStart = startOfDay(now);

  switch (state.range) {
    case "today":
      return {
        startMs: todayStart,
        endMs: now,
        startDate: localDateKey(todayStart),
        endDate: localDateKey(now),
        label: "Today"
      };
    case "yesterday": {
      const start = addDays(todayStart, -1);
      return {
        startMs: start,
        endMs: todayStart - 1,
        startDate: localDateKey(start),
        endDate: localDateKey(start),
        label: "Yesterday"
      };
    }
    case "7d": {
      const start = addDays(todayStart, -6);
      return {
        startMs: start,
        endMs: now,
        startDate: localDateKey(start),
        endDate: localDateKey(now),
        label: "Last 7 days"
      };
    }
    case "30d": {
      const start = addDays(todayStart, -29);
      return {
        startMs: start,
        endMs: now,
        startDate: localDateKey(start),
        endDate: localDateKey(now),
        label: "Last 30 days"
      };
    }
    case "90d": {
      const start = addDays(todayStart, -89);
      return {
        startMs: start,
        endMs: now,
        startDate: localDateKey(start),
        endDate: localDateKey(now),
        label: "Last 90 days"
      };
    }
    case "365d": {
      const start = addDays(todayStart, -364);
      return {
        startMs: start,
        endMs: now,
        startDate: localDateKey(start),
        endDate: localDateKey(now),
        label: "Last 365 days"
      };
    }
    case "week": {
      const start = startOfWeek(now);
      return {
        startMs: start,
        endMs: now,
        startDate: localDateKey(start),
        endDate: localDateKey(now),
        label: "This week"
      };
    }
    case "all":
      return {
        startMs: 0,
        endMs: now,
        startDate: null,
        endDate: null,
        label: "All time"
      };
    case "custom":
    default: {
      const startKey =
        state.customStart || localDateKey(addDays(todayStart, -6));
      const endKey = state.customEnd || localDateKey(now);
      const start = dateKeyToDate(startKey).getTime();
      let end = addDays(dateKeyToDate(endKey).getTime(), 1) - 1;
      if (end < start) end = addDays(start, 1) - 1;
      return {
        startMs: start,
        endMs: end,
        startDate: localDateKey(start),
        endDate: localDateKey(end),
        label: `${formatDateShort(startKey)} \u2013 ${formatDateShort(endKey)}`
      };
    }
  }
}

function previousRange(range) {
  if (!range || !range.startDate || !range.endDate) return null;
  const start = dateKeyToDate(range.startDate).getTime();
  const endExclusive =
    addDays(dateKeyToDate(range.endDate).getTime(), 1);
  const length = endExclusive - start;
  if (length <= 0) return null;
  const prevStart = start - length;
  const prevEnd = start - 1;
  return {
    startMs: prevStart,
    endMs: prevEnd,
    startDate: localDateKey(prevStart),
    endDate: localDateKey(prevEnd),
    label: `${formatDateShort(prevStart)} \u2013 ${formatDateShort(prevEnd)}`
  };
}

async function refresh() {
  if (state.loading) return;
  state.loading = true;

  try {
    const range = getRange();
    state.rangeInfo = range;
    const prev = previousRange(range);
    const useHistory = Boolean(state.includeHistory && state.historyMeta);
    const dailyPromise = range.startDate
      ? getDailyRange(range.startDate, range.endDate)
      : getAllDaily();
    const prevDailyPromise = prev
      ? getDailyRange(prev.startDate, prev.endDate)
      : Promise.resolve([]);
    const prevSessionsPromise = prev
      ? getSessionsRange(prev.startMs, prev.endMs)
      : Promise.resolve([]);
    const historyDailyPromise = useHistory
      ? range.startDate
        ? getHistoryDailyRange(range.startDate, range.endDate)
        : getAllHistoryDaily()
      : Promise.resolve([]);
    const historySessionsPromise = useHistory
      ? getHistorySessionsRange(range.startMs, range.endMs)
      : Promise.resolve([]);
    const historyPrevDailyPromise =
      useHistory && prev
        ? getHistoryDailyRange(prev.startDate, prev.endDate)
        : Promise.resolve([]);
    const historyPrevSessionsPromise =
      useHistory && prev
        ? getHistorySessionsRange(prev.startMs, prev.endMs)
        : Promise.resolve([]);

    const [
      liveDaily,
      liveSessions,
      livePrevDaily,
      livePrevSessions,
      historyDaily,
      historySessions,
      historyPrevDaily,
      historyPrevSessions
    ] = await Promise.all([
      dailyPromise,
      getSessionsRange(range.startMs, range.endMs),
      prevDailyPromise,
      prevSessionsPromise,
      historyDailyPromise,
      historySessionsPromise,
      historyPrevDailyPromise,
      historyPrevSessionsPromise
    ]);

    state.liveDaily = liveDaily;
    state.liveSessions = liveSessions;
    state.livePrevDaily = livePrevDaily;
    state.livePrevSessions = livePrevSessions;
    state.historyDaily = historyDaily;
    state.historySessions = historySessions;
    state.historyPrevDaily = historyPrevDaily;
    state.historyPrevSessions = historyPrevSessions;
    state.prevRange = prev;
    rebuildMerged();
    renderAll();
    updateRangeLabels();
    updateProvenance();
  } catch (error) {
    console.error(error);
    toast(`Could not load data: ${error.message}`, true);
  } finally {
    state.loading = false;
  }
}

function rebuildMerged() {
  const includeHistory = Boolean(state.includeHistory && state.historyMeta);
  state.daily = mergeDailyRows({
    liveRows: state.liveDaily,
    historyRows: state.historyDaily,
    includeHistory
  });
  state.sessions = mergeSessionLists({
    liveSessions: state.liveSessions,
    historySessions: state.historySessions,
    includeHistory
  });
  state.prevDaily = mergeDailyRows({
    liveRows: state.livePrevDaily,
    historyRows: state.historyPrevDaily,
    includeHistory
  });
  state.prevSessions = mergeSessionLists({
    liveSessions: state.livePrevSessions,
    historySessions: state.historyPrevSessions,
    includeHistory
  });
}

function updateRangeLabels() {
  const total = sum(state.daily, (row) => row.seconds || 0);
  const range = state.rangeInfo;
  $("#view-subtitle").textContent = `${range.label} \u00b7 ${formatDuration(
    total
  )} tracked`;
}

function updateProvenance() {
  const target = $("#provenance");
  if (!target) return;
  const measured = sum(state.daily, (row) => row.measuredSeconds || 0);
  const estimated = sum(state.daily, (row) => row.estimatedSeconds || 0);
  if (!state.historyMeta) {
    target.hidden = true;
    target.textContent = "";
    return;
  }
  target.hidden = false;
  if (!state.includeHistory) {
    target.textContent = "Imported history excluded from this view";
    return;
  }
  if (estimated <= 0) {
    target.textContent = "No estimated history in this range \u00b7 measured only";
    return;
  }
  target.textContent = `Includes estimated time from Chrome history \u00b7 ${formatDuration(
    measured
  )} measured \u00b7 ${formatDuration(estimated)} estimated`;
}

function renderAll() {
  updateImportCta();
  renderOverview();
  renderSites();
  renderRhythm();
  renderInsightViews();
}

function aggregateByDomain(rows) {
  return buildDomainFeatures(rows).sort((a, b) => b.seconds - a.seconds);
}

function dateSeries(range, rows) {
  const totals = new Map(
    buildDailyFeatures(rows).map((entry) => [entry.date, entry])
  );

  let startKey = range?.startDate;
  let endKey = range?.endDate;
  if (!startKey || !endKey) {
    const keys = [...totals.keys()].sort();
    if (keys.length === 0) return [];
    startKey = keys[0];
    endKey = keys[keys.length - 1];
  }

  const out = [];
  let current = dateKeyToDate(startKey);
  const end = dateKeyToDate(endKey);
  let guard = 0;

  while (current <= end && guard < 4000) {
    const key = localDateKey(current.getTime());
    const entry = totals.get(key);
    out.push({
      date: key,
      seconds: entry?.seconds || 0,
      measuredSeconds: entry?.measuredSeconds || 0,
      estimatedSeconds: entry?.estimatedSeconds || 0
    });
    current = new Date(current);
    current.setDate(current.getDate() + 1);
    guard += 1;
  }

  return out;
}

function domainSecondsMap(rows) {
  const map = new Map();
  for (const row of rows) {
    map.set(row.domain, (map.get(row.domain) || 0) + (row.seconds || 0));
  }
  return map;
}

function siteMomentum() {
  if (!state.prevDaily.length) return null;
  const current = domainSecondsMap(state.daily);
  const previous = domainSecondsMap(state.prevDaily);
  const domains = new Set([...current.keys(), ...previous.keys()]);
  const rows = [...domains]
    .map((domain) => {
      const now = current.get(domain) || 0;
      const before = previous.get(domain) || 0;
      return { domain, now, before, delta: now - before };
    })
    .filter((row) => Math.abs(row.delta) >= 60);
  rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return rows.slice(0, 5);
}

function ledeSpan() {
  const range = state.rangeInfo;
  if (!range) return "";
  if (range.startDate && range.endDate) {
    const start = formatDateShort(range.startDate);
    const end = formatDateShort(range.endDate);
    return start === end ? start : `${start} \u2013 ${end}`;
  }
  return range.label || "";
}

function renderOverview() {
  const domains = aggregateByDomain(state.daily);
  const total = sum(state.daily, (row) => row.seconds || 0);
  const measured = sum(state.daily, (row) => row.measuredSeconds || 0);
  const estimated = sum(state.daily, (row) => row.estimatedSeconds || 0);
  const prevTotal = sum(state.prevDaily, (row) => row.seconds || 0);
  const series = dateSeries(state.rangeInfo, state.daily);
  const perDay = total / Math.max(1, series.length);

  const lede = $("#overview-lede");
  if (lede) {
    if (total <= 0) {
      lede.innerHTML = `<p class="lede-line lede-quiet">${
        state.syncing
          ? "Reading your Chrome history… your story appears here in a moment."
          : state.historyMeta
          ? "Nothing in this range. Try a wider range, or browse for a minute."
          : ""
      }</p>`;
    } else {
      // Hook: project the current pace over a year, in waking days (16h each).
      const yearHours = (perDay * 365) / 3600;
      const wakingDays = yearHours / 16;
      const enoughData = series.filter((p) => p.seconds > 0).length >= 5;
      const top = domains[0];
      const topShare = top ? top.seconds / total : 0;
      const change = prevTotal > 0 ? Math.round(((total - prevTotal) / prevTotal) * 100) : null;
      const approx = estimated > 0 ? "~" : "";

      const hero = enoughData
        ? `<div class="hook-num">${approx}${Math.round(wakingDays)}<span>waking days</span></div>
           <p class="hook-line">of the next year are on course to go to your browser, <em>at today's pace.</em></p>`
        : `<div class="hook-num">${approx}${escapeHtml(formatDuration(total))}</div>
           <p class="hook-line">of browsing so far. Give it a few days and I'll show where a year of this adds up.</p>`;

      const stats = [
        [formatDuration(perDay), "a day"],
        top ? [`${Math.round(topShare * 100)}%`, `on ${top.domain}`] : null,
        change != null && Math.abs(change) >= 2
          ? [`${change > 0 ? "+" : "−"}${Math.abs(change)}%`, "vs previous period"]
          : null
      ].filter(Boolean);

      lede.innerHTML = `<div class="hook">${hero}</div>
        <div class="hook-stats">${stats
          .map(([v, l]) => `<div><b>${escapeHtml(v)}</b><span>${escapeHtml(l)}</span></div>`)
          .join("")}</div>
        <p class="lede-meta">${escapeHtml(ledeSpan())}</p>`;
    }
  }


  if (lede) lede.hidden = !lede.textContent.trim();

  $("#top-sites-total").textContent = `${domains.length} site${
    domains.length === 1 ? "" : "s"
  }${estimated > 0 ? " \u00b7 includes estimated" : ""}`;

  renderBars(
    $("#overview-top-sites"),
    domains.slice(0, 6).map((entry) => ({
      label: entry.domain,
      value: entry.seconds,
      measuredSeconds: entry.measuredSeconds,
      estimatedSeconds: entry.estimatedSeconds,
      domain: entry.domain
    })),
    {
      onSelect: (item) => openSiteDetail(item.domain),
      emptyText: "No browsing recorded in this range yet."
    }
  );

  const busiest = series.reduce(
    (best, point) => (point.seconds > (best?.seconds || 0) ? point : best),
    null
  );
  $("#overview-trend-caption").textContent = busiest
    ? `busiest ${formatDateShort(busiest.date)} \u00b7 ${formatDuration(
        busiest.seconds
      )}`
    : "";
  renderLineChart(
    $("#overview-trend"),
    series.map((point) => ({ date: point.date, value: point.seconds })),
    { smooth: series.length > 30 ? 7 : 3 }
  );

  const byCat = new Map();
  for (const entry of domains) {
    const id = categorize(entry.domain);
    byCat.set(id, (byCat.get(id) || 0) + entry.seconds);
  }
  renderDonut(
    $("#overview-categories"),
    [...byCat.entries()]
      .map(([id, value]) => ({ label: categoryMeta(id).label, color: categoryMeta(id).color, value }))
      .sort((a, b) => b.value - a.value),
    { centerValue: formatDuration(total), centerLabel: "total" }
  );
}

function renderSites() {
  const domains = aggregateByDomain(state.daily);
  const grand = sum(domains, (e) => e.seconds) || 1;
  const filter = state.siteFilter.trim().toLowerCase();
  const target = $("#sites-groups");

  const groups = new Map();
  for (const entry of domains) {
    if (filter && !entry.domain.includes(filter)) continue;
    const id = categorize(entry.domain);
    let g = groups.get(id);
    if (!g) groups.set(id, (g = { meta: categoryMeta(id), seconds: 0, visits: 0, sites: [] }));
    g.seconds += entry.seconds;
    g.visits += entry.visits;
    g.sites.push(entry);
  }
  if (!groups.size) {
    target.innerHTML = `<p class="empty">No sites ${filter ? "match this filter" : "in this range"}.</p>`;
    return;
  }

  const byVisits = state.siteSort === "visits";
  const ordered = [...groups.values()].sort((a, b) => b.seconds - a.seconds);
  target.innerHTML = ordered
    .map((g, gi) => {
      g.sites.sort((a, b) => (byVisits ? b.visits - a.visits : b.seconds - a.seconds));
      const rows = g.sites
        .map((e, i) => {
          const time = e.estimatedSeconds > 0 && e.measuredSeconds <= 0 ? `~${formatDuration(e.seconds)}` : formatDuration(e.seconds);
          return `<li class="site-row" data-domain="${escapeHtml(e.domain)}"${i >= 6 && !filter ? " data-extra hidden" : ""}>
            <span class="site-name">${escapeHtml(e.domain)}</span>
            <span class="muted num">${e.visits} visit${e.visits === 1 ? "" : "s"}</span>
            <span class="num">${time}</span></li>`;
        })
        .join("");
      const more = g.sites.length > 6 && !filter
        ? `<li class="site-more"><button type="button" class="text-link" data-expand>Show ${g.sites.length - 6} more</button></li>`
        : "";
      return `<details class="site-group"${gi < 3 || filter ? " open" : ""}>
        <summary><span class="swatch-dot" style="background:${g.meta.color}"></span>
          <span class="group-name">${escapeHtml(g.meta.label)}</span>
          <span class="group-meta">${g.sites.length} site${g.sites.length === 1 ? "" : "s"} · ${formatDuration(g.seconds)} · ${Math.round((g.seconds / grand) * 100)}%</span>
          <span class="group-bar"><span style="width:${Math.max(2, (g.seconds / grand) * 100)}%;background:${g.meta.color}"></span></span>
        </summary><ul class="site-list">${rows}${more}</ul></details>`;
    })
    .join("");
}

function renderRhythm() {
  const series = dateSeries(state.rangeInfo, state.daily);
  renderCalendar($("#calendar"), series);
  const busiest = series.reduce((b, p) => (p.seconds > (b?.seconds || 0) ? p : b), null);
  $("#calendar-caption").textContent = busiest
    ? `busiest: ${formatDateShort(busiest.date)} · ${(busiest.seconds / 3600).toFixed(1)} h`
    : "";
  renderSleep();
}

function renderMomentum() {
  const container = $("#momentum");
  const caption = $("#momentum-caption");
  const rows = siteMomentum();

  if (!rows) {
    caption.textContent = "";
    container.innerHTML =
      '<p class="empty">No previous period to compare.</p>';
    return;
  }
  if (!rows.length) {
    caption.textContent = "";
    container.innerHTML =
      '<p class="empty">No meaningful shifts between periods.</p>';
    return;
  }

  caption.textContent = state.includeHistory && state.historyMeta
    ? "vs previous period \u00b7 includes estimated"
    : "vs previous period";
  const max = Math.max(...rows.map((row) => Math.abs(row.delta)));
  container.innerHTML = rows
    .map((row) => {
      const dir = row.delta >= 0 ? "up" : "down";
      const width = Math.max(2, (Math.abs(row.delta) / max) * 100);
      return `<div class="momentum-row">
        <span class="momentum-name">${escapeHtml(row.domain)}</span>
        <span class="momentum-track"><span class="momentum-fill ${dir}" style="width:${width}%"></span></span>
        <span class="momentum-delta ${dir}">${
          dir === "up" ? "+" : "\u2212"
        }${formatDuration(Math.abs(row.delta))}</span>
      </div>`;
    })
    .join("");
}

function onSitesClick(event) {
  const expand = event.target.closest("[data-expand]");
  if (expand) {
    const list = expand.closest("ul");
    list.querySelectorAll("[data-extra]").forEach((el) => (el.hidden = false));
    expand.closest("li").remove();
    return;
  }
  const row = event.target.closest(".site-row");
  if (!row) return;
  openSiteDetail(row.dataset.domain);
}

function lastNDays(count) {
  const today = startOfDay(Date.now());
  const keys = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    keys.push(localDateKey(addDays(today, -index)));
  }
  return keys;
}

async function openSiteDetail(domain) {
  if (!domain) return;
  const range = state.rangeInfo || getRange();

  try {
    const useHistory = Boolean(state.includeHistory && state.historyMeta);
    const [liveDailyRows, liveVisits, historyDailyRows, historyVisits] =
      await Promise.all([
        getDailyByDomain(domain),
        getVisitsByDomainRange(domain, range.startMs, range.endMs),
        useHistory
          ? getHistoryDailyByDomain(domain)
          : Promise.resolve([]),
        useHistory
          ? getHistoryVisitsByDomainRange(domain, range.startMs, range.endMs)
          : Promise.resolve([])
      ]);
    const dailyRows = mergeDailyRows({
      liveRows: liveDailyRows,
      historyRows: historyDailyRows,
      includeHistory: useHistory
    });
    const visits = mergeVisitLists({
      liveVisits,
      historyVisits,
      includeHistory: useHistory
    });

    const total = sum(dailyRows, (row) => row.seconds || 0);
    const totalMeasured = sum(
      dailyRows,
      (row) => row.measuredSeconds || 0
    );
    const totalEstimated = sum(
      dailyRows,
      (row) => row.estimatedSeconds || 0
    );
    const totalVisits = sum(dailyRows, (row) => row.visits || 0);
    const hours = new Array(24).fill(0);
    for (const row of dailyRows) {
      for (let hour = 0; hour < 24; hour += 1) {
        hours[hour] += row.hours?.[hour] || 0;
      }
    }

    const dayMap = new Map(
      dailyRows.map((row) => [row.date, row.seconds || 0])
    );
    const sparkValues = lastNDays(30).map((key) => dayMap.get(key) || 0);

    const urlMap = new Map();
    for (const visit of visits) {
      let entry = urlMap.get(visit.url);
      if (!entry) {
        entry = {
          url: visit.url,
          title: visit.title || visit.url,
          seconds: 0,
          measuredSeconds: 0,
          estimatedSeconds: 0,
          visits: 0
        };
        urlMap.set(visit.url, entry);
      }
      entry.seconds += visit.seconds || 0;
      entry.measuredSeconds += visit.measuredSeconds || 0;
      entry.estimatedSeconds += visit.estimatedSeconds || 0;
      entry.visits += 1;
      if (visit.title) entry.title = visit.title;
    }

    const topUrls = [...urlMap.values()]
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 10);
    const recent = [...visits]
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 20);
    const rangeSeconds = sum(visits, (visit) => visit.seconds || 0);
    const rangeMeasured = sum(visits, (visit) => visit.measuredSeconds || 0);
    const rangeEstimated = sum(visits, (visit) => visit.estimatedSeconds || 0);
    const activeDays = new Set(
      visits.map((visit) => localDateKey(visit.startedAt))
    ).size;

    const rangeHint =
      rangeMeasured > 0 && rangeEstimated > 0
        ? `${formatDuration(rangeMeasured)} measured \u00b7 ${formatDuration(
            rangeEstimated
          )} estimated`
        : rangeEstimated > 0
        ? "Estimated from imported history"
        : range.label;

    const topUrlRows = topUrls.length
      ? topUrls
          .map((entry) => {
            const time =
              entry.measuredSeconds > 0 && entry.estimatedSeconds > 0
                ? `${formatDuration(entry.seconds)}<div class="time-split">${formatDuration(
                    entry.measuredSeconds
                  )} live \u00b7 ${formatDuration(
                    entry.estimatedSeconds
                  )} est.</div>`
                : entry.estimatedSeconds > 0
                ? `~${formatDuration(entry.seconds)}`
                : formatDuration(entry.seconds);
            return `
        <tr>
          <td>
            <span class="site-name">${escapeHtml(entry.title)}</span>
            <div class="muted">${escapeHtml(entry.url)}</div>
          </td>
          <td class="num">${time}</td>
          <td class="num">${entry.visits}</td>
        </tr>`;
          })
          .join("")
      : `<tr><td colspan="3" class="empty">No page-level visits in this range.</td></tr>`;

    const recentRows = recent.length
      ? recent
          .map(
            (visit) => `
        <tr>
          <td class="num">${formatDateTime(visit.startedAt)}</td>
          <td>
            <span class="site-name">${escapeHtml(
              visit.title || visit.domain
            )}</span>
            <div class="muted">${escapeHtml(visit.url)}${
              visit.source === "history" ? " \u00b7 estimated" : ""
            }</div>
          </td>
          <td class="num">${visit.source === "history" ? "~" : ""}${formatDuration(
            visit.seconds
          )}</td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="3" class="empty">No visits in this range.</td></tr>`;

    $("#modal-content").innerHTML = `
      <div class="modal-head">
        <div>
          <h2>${escapeHtml(domain)}</h2>
          <div class="muted">${formatDuration(
            total
          )} all time${
            totalEstimated > 0
              ? ` (${formatDuration(totalMeasured)} measured \u00b7 ${formatDuration(
                  totalEstimated
                )} estimated)`
              : ""
          } \u00b7 ${totalVisits} visits</div>
        </div>
        <button type="button" class="modal-close" data-close-modal aria-label="Close">\u00d7</button>
      </div>
      <div class="modal-body">
        <div class="cards">
          ${cardHtml({
            label: "In range",
            value: formatDuration(rangeSeconds),
            hint: rangeHint
          })}
          ${cardHtml({
            label: "Visits in range",
            value: String(visits.length),
            hint:
              rangeEstimated > 0
                ? `${visits.length - sum(
                    visits,
                    (visit) => (visit.source === "history" ? 1 : 0)
                  )} live \u00b7 ${sum(
                    visits,
                    (visit) => (visit.source === "history" ? 1 : 0)
                  )} history`
                : "Page loads tracked"
          })}
          ${cardHtml({
            label: "Avg visit",
            value: visits.length
              ? formatDuration(rangeSeconds / visits.length)
              : "\u2014",
            hint: "Time per page load"
          })}
          ${cardHtml({
            label: "Active days",
            value: String(activeDays),
            hint: "Days with this site"
          })}
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Last 30 days</h2></div>
          <div id="site-spark"></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>By hour</h2></div>
          <div id="site-hours" class="chart"></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Top pages in range</h2></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Page</th><th>Time</th><th>Visits</th></tr></thead>
              <tbody>${topUrlRows}</tbody>
            </table>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Recent visits</h2></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Time</th><th>Page</th><th>Duration</th></tr></thead>
              <tbody>${recentRows}</tbody>
            </table>
          </div>
        </div>
      </div>`;

    $("#modal-root").hidden = false;
    renderSparkline($("#site-spark"), sparkValues);
    renderColumns(
      $("#site-hours"),
      hours.map((value, hour) => ({
        label: String(hour).padStart(2, "0"),
        value,
        title: `${String(hour).padStart(2, "0")}:00 \u2014 ${formatDuration(
          value
        )}`
      })),
      { emptyText: "No activity yet.", maxLabels: 8, height: 160 }
    );
  } catch (error) {
    console.error(error);
    toast(`Could not load site details: ${error.message}`, true);
  }
}

function onModalClick(event) {
  if (
    event.target === $("#modal-root") ||
    event.target.closest("[data-close-modal]")
  ) {
    closeModal();
  }
}

function closeModal() {
  const root = $("#modal-root");
  if (!root || root.hidden) return;
  root.hidden = true;
  $("#modal-content").innerHTML = "";
}

function fillSettingsForm() {
  $("#setting-paused").checked = Boolean(state.settings.paused);
  $("#setting-idle").value = state.settings.idleSeconds ?? 60;
  $("#setting-gap").value = state.settings.sessionGapMinutes ?? 5;
  $("#setting-excluded").value = (
    state.settings.excludedDomains || []
  ).join("\n");
  $("#setting-retention").value = state.settings.retentionDays ?? 0;
  $("#history-days").value = String(state.settings.historyImportDays || 90);
}

function syncHistoryControls() {
  const hasHistory = Boolean(state.historyMeta);
  $("#history-toggle-wrap").hidden = !hasHistory;
  $("#include-history").checked = Boolean(state.includeHistory);
  $("#include-history").disabled = !hasHistory || state.importing;
  $("#history-clear").hidden = !hasHistory;
  $("#history-clear").disabled = state.importing;
  $("#history-import").disabled = state.importing;
  $("#history-days").disabled = state.importing;
  $("#history-import").textContent = state.importing
    ? "Importing\u2026"
    : "Import history";
}

function percentText(value) {
  if (!Number.isFinite(value)) return "n/a";
  return `${Math.round(value * 100)}%`;
}

function renderHistoryPanel() {
  const status = $("#history-status");
  const stats = $("#history-stats");
  const progress = $("#history-progress");
  if (!status || !stats) return;

  if (!state.historyMeta) {
    status.textContent = "Not imported";
    stats.innerHTML = "";
    if (progress) progress.textContent = "";
    return;
  }

  const meta = state.historyMeta;
  status.textContent = meta.truncated
    ? `Imported \u00b7 partial \u00b7 ${formatDateTime(meta.at)}`
    : `Imported \u00b7 ${formatDateTime(meta.at)}`;
  if (progress) progress.textContent = "";

  const covered =
    meta.coveredStart != null && meta.coveredEnd != null
      ? `${formatDateShort(
          localDateKey(meta.coveredStart)
        )} \u2013 ${formatDateShort(localDateKey(meta.coveredEnd))}`
      : "No visits found";
  const dimensions = meta.confidence?.dimensions || {};
  const caps = meta.capsHit?.length
    ? ` \u00b7 caps: ${meta.capsHit.join(", ")}`
    : "";
  const truncation = meta.truncated
    ? ` \u00b7 truncated${
        meta.truncatedWindows
          ? ` (${meta.truncatedWindows} windows)`
          : ""
      }${caps}`
    : "";
  const rows = [
    ["Requested", `${meta.requestedDays || meta.days || 0} days`],
    [
      "Active range",
      `${covered} \u00b7 ${meta.coveredDays || 0} active days`
    ],
    [
      "Search windows",
      `${meta.windowsCompleted || 0}/${meta.windowsRequested || 0} \u00b7 ${percentText(
        meta.coverageRatio
      )}${truncation}`
    ],
    [
      "Visits",
      `${meta.visits || 0} \u00b7 ${meta.sessions || 0} ${
        meta.sessions === 1 ? "session" : "sessions"
      }`
    ],
    [
      "Estimated time",
      `${formatDuration(meta.lowSeconds || 0)} \u2013 ${formatDuration(
        meta.liberalSeconds || 0
      )} \u00b7 moderate ${formatDuration(meta.moderateSeconds || 0)}`
    ],
    [
      "Duration confidence",
      `${meta.confidence?.label || "unknown"} \u00b7 ${percentText(
        meta.confidence?.duration
      )}`
    ],
    [
      "Visit count confidence",
      `${meta.confidence?.visitCountLabel || "unknown"} \u00b7 ${percentText(
        meta.confidence?.visitCount
      )}`
    ],
    [
      "Confidence detail",
      `locality ${percentText(dimensions.locality)} \u00b7 transition ${percentText(
        dimensions.transition
      )} \u00b7 interval ${percentText(
        dimensions.interval
      )} \u00b7 session ${percentText(
        dimensions.session
      )} \u00b7 window coverage ${percentText(dimensions.coverage)}`
    ],
    [
      "Duplicates",
      `${meta.confirmedDuplicates || 0} confirmed \u00b7 ${
        meta.possibleDuplicates || 0
      } possible (kept)`
    ],
    [
      "Skipped",
      `${meta.skippedSynced || 0} synced \u00b7 ${
        meta.skippedUntrackable || 0
      } untrackable \u00b7 ${meta.skippedExcluded || 0} excluded${
        meta.localityAvailable ? "" : " \u00b7 isLocal unavailable"
      }`
    ]
  ];

  stats.innerHTML = rows
    .map(
      ([label, value]) =>
        `<div class="history-stat"><dt>${escapeHtml(
          label
        )}</dt><dd>${escapeHtml(value)}</dd></div>`
    )
    .join("");
}

function rangeForImportDays(days) {
  if (days >= 365) return "365d";
  if (days >= 90) return "90d";
  if (days >= 30) return "30d";
  return "7d";
}

async function onImportHistory() {
  if (state.importing) return;
  if (!state.historyMeta) {
    openImportDialog();
    return;
  }
  state.importing = true;
  syncHistoryControls();
  const progress = $("#history-progress");
  if (progress) progress.textContent = "Starting import\u2026";

  try {
    const days = Number($("#history-days").value) || 365;
    const stats = await importHistory({
      mode: "full",
      days,
      settings: state.settings,
      onProgress: (message) => {
        if (progress) progress.textContent = message;
      }
    });
    if (stats && stats.skipped) {
      state.importing = false;
      syncHistoryControls();
      if (progress) progress.textContent = "";
      toast("A background sync is already running \u2014 it will finish shortly.");
      pollSync();
      return;
    }
    state.historyMeta = stats;
    state.insightsStamp = 0;
    state.settings.historyImportDays = days;
    state.settings.includeHistory = true;
    state.includeHistory = true;
    if (stats.visits > 0) {
      const nextRange = rangeForImportDays(days);
      if (nextRange !== state.range) {
        state.range = nextRange;
        $("#range-select").value = nextRange;
        $("#custom-range").hidden = true;
      }
    }
    await saveSettings(state.settings);
    state.importing = false;
    syncHistoryControls();
    renderHistoryPanel();
    await refresh();
    updateStorageUsage();
    if (stats.visits > 0) {
      toast(
        `Imported ${stats.visits.toLocaleString()} visits \u00b7 ${formatDuration(
          stats.moderateSeconds
        )} estimated \u00b7 showing ${getRange().label}`
      );
    } else {
      const reasons = [];
      if (stats.confirmedDuplicates) {
        reasons.push(
          `${stats.confirmedDuplicates.toLocaleString()} already measured`
        );
      }
      if (stats.skippedSynced) {
        reasons.push(`${stats.skippedSynced.toLocaleString()} synced`);
      }
      if (stats.skippedUntrackable) {
        reasons.push(`${stats.skippedUntrackable.toLocaleString()} untrackable`);
      }
      if (stats.skippedExcluded) {
        reasons.push(`${stats.skippedExcluded.toLocaleString()} excluded`);
      }
      toast(
        `No new history time: ${
          reasons.join(" \u00b7 ") || "no visits in this window"
        }`,
        true
      );
    }
  } catch (error) {
    state.importing = false;
    syncHistoryControls();
    if (progress) progress.textContent = "";
    toast(`History import failed: ${error.message}`, true);
  }
}

async function onClearHistory() {
  if (
    !confirm(
      "Remove imported Chrome history? Measured tracking data is kept."
    )
  ) {
    return;
  }
  try {
    await clearImportedHistory();
    state.historyMeta = null;
    state.includeHistory = false;
    state.settings.includeHistory = false;
    state.historyDaily = [];
    state.historySessions = [];
    state.historyPrevDaily = [];
    state.historyPrevSessions = [];
    await saveSettings(state.settings);
    syncHistoryControls();
    renderHistoryPanel();
    await refresh();
    toast("Imported history removed");
  } catch (error) {
    toast(`Could not remove history: ${error.message}`, true);
  }
}

async function onIncludeHistoryChange(event) {
  state.includeHistory = event.target.checked;
  state.settings.includeHistory = state.includeHistory;
  try {
    await saveSettings(state.settings);
    await refresh();
    syncHistoryControls();
  } catch (error) {
    toast(`Could not update history view: ${error.message}`, true);
  }
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

async function onSaveSettings(event) {
  event.preventDefault();

  const settings = {
    paused: $("#setting-paused").checked,
    idleSeconds: clampNumber($("#setting-idle").value, 15, 3600, 60),
    sessionGapMinutes: clampNumber($("#setting-gap").value, 1, 240, 5),
    excludedDomains: [
      ...new Set(
        $("#setting-excluded")
          .value.split("\n")
          .map((value) => value.trim().toLowerCase())
          .filter(Boolean)
      )
    ],
    retentionDays: clampNumber($("#setting-retention").value, 0, 3650, 0),
    includeHistory: state.settings.includeHistory !== false,
    historyImportDays: clampNumber($("#history-days").value, 1, 3650, 90)
  };

  try {
    await saveSettings(settings);
    state.settings = { ...DEFAULT_SETTINGS, ...settings };
    try {
      await chrome.runtime.sendMessage({
        type: "FOCUSSTATS_SETTINGS_UPDATED"
      });
    } catch {}
    $("#settings-status").textContent = "Saved";
    setTimeout(() => {
      $("#settings-status").textContent = "";
    }, 2000);
    toast("Settings saved");
    fillSettingsForm();
    syncHistoryControls();
    await refresh();
    updateStorageUsage();
  } catch (error) {
    toast(`Could not save settings: ${error.message}`, true);
  }
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

async function exportJSON() {
  try {
    const data = await exportAll();
    downloadBlob(
      `focusstats-${localDateKey(Date.now())}.json`,
      new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json"
      })
    );
    toast("Exported JSON");
  } catch (error) {
    toast(`Export failed: ${error.message}`, true);
  }
}

async function restoreJSON(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;

  try {
    const data = JSON.parse(await file.text());
    if (
      !data ||
      data.app !== "FocusStats" ||
      !Array.isArray(data.visits) ||
      !Array.isArray(data.sessions) ||
      !Array.isArray(data.daily)
    ) {
      throw new Error("This is not a FocusStats JSON backup.");
    }
    if (
      !confirm(
        "Replace all current FocusStats data with this backup? This cannot be undone."
      )
    ) {
      return;
    }
    await replaceAllData(data);
    try {
      await chrome.runtime.sendMessage({
        type: "FOCUSSTATS_SETTINGS_UPDATED"
      });
    } catch {}
    toast("Backup restored. Reloading\u2026");
    setTimeout(() => window.location.reload(), 700);
  } catch (error) {
    toast(`Restore failed: ${error.message}`, true);
  }
}

async function exportVisitsCSV() {
  try {
    const visits = await getAllVisits();
    const rows = [
      [
        "id",
        "sessionId",
        "domain",
        "url",
        "title",
        "startedAt",
        "endedAt",
        "seconds",
        "date",
        "hour",
        "weekday"
      ]
    ];
    for (const visit of visits) {
      rows.push([
        visit.id,
        visit.sessionId,
        visit.domain,
        visit.url,
        visit.title,
        new Date(visit.startedAt).toISOString(),
        new Date(visit.endedAt ?? visit.startedAt).toISOString(),
        Math.round(visit.seconds || 0),
        visit.date,
        visit.hour,
        visit.weekday
      ]);
    }
    downloadBlob(
      `focusstats-visits-${localDateKey(Date.now())}.csv`,
      new Blob([toCsv(rows)], { type: "text/csv" })
    );
    toast("Exported visits CSV");
  } catch (error) {
    toast(`Export failed: ${error.message}`, true);
  }
}

async function exportDailyCSV() {
  try {
    const daily = await getAllDaily();
    const rows = [
      [
        "date",
        "domain",
        "seconds",
        "visits",
        "firstSeen",
        "lastSeen",
        "hours"
      ]
    ];
    for (const row of daily) {
      rows.push([
        row.date,
        row.domain,
        Math.round(row.seconds || 0),
        row.visits || 0,
        row.firstSeen ? new Date(row.firstSeen).toISOString() : "",
        row.lastSeen ? new Date(row.lastSeen).toISOString() : "",
        JSON.stringify(row.hours || [])
      ]);
    }
    downloadBlob(
      `focusstats-daily-${localDateKey(Date.now())}.csv`,
      new Blob([toCsv(rows)], { type: "text/csv" })
    );
    toast("Exported daily CSV");
  } catch (error) {
    toast(`Export failed: ${error.message}`, true);
  }
}

async function resetTracking() {
  try {
    await chrome.runtime.sendMessage({ type: "FOCUSSTATS_RESET" });
  } catch {}
}

async function clearRaw() {
  if (
    !confirm(
      "Delete all visits and sessions? Daily aggregates will be kept."
    )
  ) {
    return;
  }
  try {
    await resetTracking();
    await clearRawData();
    toast("Visits and sessions cleared");
    await refresh();
    updateStorageUsage();
  } catch (error) {
    toast(`Could not clear data: ${error.message}`, true);
  }
}

async function clearAll() {
  if (!confirm("Delete ALL FocusStats data? This cannot be undone.")) return;
  try {
    await resetTracking();
    await clearAllData();
    state.historyMeta = null;
    state.includeHistory = false;
    state.settings.includeHistory = false;
    state.historyDaily = [];
    state.historySessions = [];
    state.historyPrevDaily = [];
    state.historyPrevSessions = [];
    await saveSettings(state.settings);
    syncHistoryControls();
    renderHistoryPanel();
    toast("All data cleared");
    await refresh();
    updateStorageUsage();
  } catch (error) {
    toast(`Could not clear data: ${error.message}`, true);
  }
}

async function updateStorageUsage() {
  const target = $("#storage-usage");
  const summaryTarget = $("#data-summary");
  const [summary, estimate] = await Promise.all([
    getLiveDataSummary().catch(() => null),
    navigator.storage?.estimate
      ? navigator.storage.estimate().catch(() => null)
      : Promise.resolve(null)
  ]);

  if (target) {
    target.textContent = estimate
      ? `Local storage used: ${formatBytes(estimate.usage || 0)}`
      : "Local storage usage unavailable.";
  }

  if (summaryTarget) {
    if (!summary || summary.visits === 0) {
      summaryTarget.textContent = `Measured: no live visits recorded yet \u00b7 extension ${chrome.runtime.id}`;
    } else {
      const dates =
        summary.firstDate && summary.lastDate
          ? summary.firstDate === summary.lastDate
            ? ` \u00b7 ${formatDateShort(summary.firstDate)}`
            : ` \u00b7 ${formatDateShort(
                summary.firstDate
              )}\u2013${formatDateShort(summary.lastDate)}`
          : "";
      summaryTarget.textContent = `Measured: ${summary.visits.toLocaleString()} ${
        summary.visits === 1 ? "visit" : "visits"
      } \u00b7 ${summary.sessions.toLocaleString()} ${
        summary.sessions === 1 ? "session" : "sessions"
      } \u00b7 ${formatDuration(summary.seconds)} \u00b7 ${summary.days} ${
        summary.days === 1 ? "day" : "days"
      }${dates} \u00b7 extension ${chrome.runtime.id}`;
    }
  }
}


// ---------------------------------------------------------------------------
// Automatic history sync (banner + polling)
// ---------------------------------------------------------------------------

let pollTimer = null;

function setBanner(text, kind = "info") {
  const banner = $("#sync-banner");
  if (!banner) return;
  if (!text) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.classList.toggle("error", kind === "error");
  $("#sync-spinner").hidden = kind === "error";
  $("#sync-text").textContent = text;
}

async function finishSync(firstRun) {
  state.syncing = false;
  state.historyMeta = await getImportStats();
  state.insightsStamp = 0;
  if (state.historyMeta && (firstRun || state.settings.includeHistory !== false)) {
    state.includeHistory = true;
    state.settings.includeHistory = true;
    if (firstRun) await saveSettings(state.settings);
  }
  if (firstRun && state.historyMeta?.visits > 0 && state.range === "7d") {
    state.range = "30d";
    $("#range-select").value = "30d";
  }
  syncHistoryControls();
  renderHistoryPanel();
  await refresh();
  setBanner("");
  if (firstRun && state.historyMeta?.visits > 0) {
    toast(
      `Loaded ${state.historyMeta.visits.toLocaleString()} visits from Chrome history · ${state.historyMeta.coveredDays} days`
    );
  }
}

function pollSync(firstRun = !state.historyMeta) {
  clearTimeout(pollTimer);
  state.syncing = true;
  const tick = async () => {
    const status = await getSyncStatus();
    const stale = !status || Date.now() - (status.updatedAt || 0) > SYNC_STALE_MS;
    if (status?.state === "running" && !stale) {
      setBanner(status.message || "Syncing Chrome history…");
      pollTimer = setTimeout(tick, 1200);
      return;
    }
    if (status?.state === "error") {
      state.syncing = false;
      setBanner(`History sync failed: ${status.message}`, "error");
      return;
    }
    await finishSync(firstRun);
  };
  tick();
}

async function startHistorySync() {
  if (!historyAvailable()) {
    setBanner(
      "FocusStats can't read Chrome history here. Make sure the extension has the “Read your browsing history” permission, then reload.",
      "error"
    );
    return;
  }
  const status = await getSyncStatus();
  if (
    status?.state === "running" &&
    Date.now() - (status.updatedAt || 0) < SYNC_STALE_MS
  ) {
    pollSync();
    return;
  }
  if (!state.historyMeta) {
    updateImportCta();
    return;
  }
  const firstRun = false;
  const fresh =
    state.historyMeta && Date.now() - (state.historyMeta.at || 0) < 10 * 60000;
  if (fresh) return;

  state.syncing = true;
  setBanner(firstRun ? "Reading your Chrome history…" : "Checking for new history…");
  try {
    const stats = await importHistory({
      mode: firstRun ? "full" : "incremental",
      days: state.settings.historyImportDays || 365,
      settings: state.settings,
      onProgress: (message) => setBanner(message)
    });
    if (stats?.skipped) {
      pollSync(firstRun);
      return;
    }
    await finishSync(firstRun);
  } catch (error) {
    state.syncing = false;
    setBanner(`History sync failed: ${error.message}`, "error");
  }
}

// ---------------------------------------------------------------------------
// Import consent dialog
// ---------------------------------------------------------------------------

function updateImportCta() {
  const cta = $("#import-cta");
  if (cta) cta.hidden = Boolean(state.historyMeta) || state.syncing || state.importing;
}

function openImportDialog() {
  if (state.importing || state.syncing) return;
  $("#modal-content").innerHTML = `
    <div class="import-dialog">
      <h2>Import your browsing history?</h2>
      <p class="lead">Chrome already keeps a record of the sites you have visited. FocusStats can read it so your stats start with your past months, not from zero.</p>
      <ul class="import-points">
        <li><b>What we read</b>Page addresses, titles and visit times from Chrome history. Nothing else.</li>
        <li><b>Why</b>To show when and how much you browse, and spot your habits.</li>
        <li><b>Where it goes</b>Nowhere. It stays on this computer. Nothing is uploaded or shared.</li>
        <li><b>Your control</b>Remove it any time in Settings &amp; data.</li>
      </ul>
      <p class="muted small">Chrome doesn't record time spent on a page, so past time is estimated and marked with ~.</p>
      <p class="muted" id="import-progress" aria-live="polite"></p>
      <div class="dialog-actions">
        <button type="button" data-close-modal id="import-cancel">Not now</button>
        <button type="button" class="primary" id="import-go">Import history</button>
      </div>
    </div>`;
  $("#modal-root").hidden = false;
  $("#import-go").addEventListener("click", runDialogImport);
  $("#import-go").focus();
}

async function runDialogImport() {
  const go = $("#import-go");
  const progress = $("#import-progress");
  go.disabled = true;
  go.textContent = "Importing…";
  $("#import-cancel").hidden = true;
  state.importing = true;
  updateImportCta();
  try {
    const stats = await importHistory({
      mode: "full",
      days: 365,
      settings: state.settings,
      onProgress: (m) => {
        progress.textContent = m;
      }
    });
    state.importing = false;
    if (stats?.skipped) {
      progress.textContent = "A sync is already running. It will finish shortly.";
      closeModal();
      pollSync(true);
      return;
    }
    closeModal();
    await finishSync(true);
  } catch (error) {
    state.importing = false;
    go.disabled = false;
    go.textContent = "Try again";
    $("#import-cancel").hidden = false;
    progress.textContent = `Import failed: ${error.message}`;
    updateImportCta();
  }
}


// ---------------------------------------------------------------------------
// Insights data + rendering
// ---------------------------------------------------------------------------

const INSIGHT_LOOKBACK_DAYS = 180;
let insightsLoading = null;

async function loadInsightData() {
  const useHistory = Boolean(state.includeHistory && state.historyMeta);
  const cutoffMs = startOfDay(Date.now()) - INSIGHT_LOOKBACK_DAYS * 86400000;
  const cutoffKey = localDateKey(cutoffMs);
  const [liveDaily, histDaily, liveSessions, histSessions, liveVisits, histVisits] =
    await Promise.all([
      getAllDaily(),
      useHistory ? getAllHistoryDaily() : [],
      dbGetAllSessions(),
      useHistory ? getAllHistorySessions() : [],
      getAllVisits(),
      useHistory ? dbGetAllHistoryVisits() : []
    ]);
  const inRange = (v) => (v.startedAt || 0) >= cutoffMs;
  const daily = mergeDailyRows({
    liveRows: liveDaily.filter((r) => r.date >= cutoffKey),
    historyRows: histDaily.filter((r) => r.date >= cutoffKey),
    includeHistory: useHistory
  });
  const sessions = mergeSessionLists({
    liveSessions: liveSessions.filter(inRange),
    historySessions: histSessions.filter(inRange),
    includeHistory: useHistory
  });
  const visits = mergeVisitLists({
    liveVisits: liveVisits.filter(inRange),
    historyVisits: histVisits.filter(inRange),
    includeHistory: useHistory
  });
  const total = sum(daily, (r) => r.seconds || 0) || 1;
  const estimatedShare = sum(daily, (r) => r.estimatedSeconds || 0) / total;
  state.allDaily = daily;
  state.insights = buildInsights({ daily, sessions, visits, estimatedShare });
  state.insightsStamp = Date.now();
}

async function renderInsightViews() {
  if (!state.insights || Date.now() - state.insightsStamp > 60000) {
    insightsLoading ||= loadInsightData().finally(() => {
      insightsLoading = null;
    });
    try {
      await insightsLoading;
    } catch (error) {
      console.error(error);
      return;
    }
  }
  if (state.view === "insights") renderInsights();
  if (state.view === "habits") renderHabits();
  if (state.view === "rhythm") renderSleep();
}

function renderSleep() {
  const ins = state.insights;
  if (!ins) return;
  renderSleepChart($("#rhythm-sleep"), ins.nights);
  $("#sleep-caption").textContent = ins.sleep
    ? `typically ${clockLabel(ins.sleep.medianBed)} → ${clockLabel(ins.sleep.medianWake)} · ${ins.sleep.medianHours.toFixed(1)}h`
    : "";
}

function scoreBand(score, labels) {
  if (!Number.isFinite(score)) return "Not enough data yet";
  return score >= 70 ? labels[0] : score >= 40 ? labels[1] : labels[2];
}

function renderInsights() {
  const ins = state.insights;
  if (!ins) return;
  const { scores, meta } = ins;

  const estPct = Math.round((meta.estimatedShare || 0) * 100);
  $("#insights-basis").textContent =
    `Your last ${meta.days} days · ${meta.confidence} confidence` +
    (estPct > 0 ? ` · ${estPct}% of time estimated from Chrome history` : "");

  const ss = scores.sessions;
  const load = scores.load;
  const loadChange = load && load.baseline ? Math.round(((load.recent - load.baseline) / load.baseline) * 100) : null;

  // Share of days that look like a normal day for this person.
  const actives = ins.completeSeries.filter((p) => p.seconds > 0).map((p) => p.seconds).sort((x, y) => x - y);
  const med = actives.length ? actives[Math.floor(actives.length / 2)] : 0;
  const typical = actives.length >= 7 ? actives.filter((v) => v >= med * 0.7 && v <= med * 1.3).length / actives.length : null;

  const rings = [
    {
      label: "Unbroken focus",
      fraction: ss.count ? ss.deepShare : null,
      center: `${Math.round((ss.deepShare || 0) * 100)}%`,
      text: "of your browsing happens in 20+ minute stretches without a break. Higher means less jumping around."
    },
    {
      label: "Time on purpose",
      fraction: scores.purposeful + scores.leisure > 0 ? scores.purposeful : null,
      center: `${Math.round((scores.purposeful || 0) * 100)}%`,
      text: "of your time goes to work, coding, learning and AI sites. The rest is leisure and everything else."
    },
    {
      label: "Steady days",
      fraction: typical,
      center: `${Math.round((typical || 0) * 100)}%`,
      text: "of your days look like a normal day for you. Lower means your usage swings a lot."
    }
  ];
  $("#score-row").innerHTML = rings.map((_, i) => `<div class="ring-item" id="ring-${i}"></div>`).join("");
  rings.forEach((r, i) => renderRing($(`#ring-${i}`), r.fraction, r));

  if (load && loadChange != null) {
    $("#insights-basis").textContent =
      `This week: ${formatDuration(load.recent)} a day, ${loadChange === 0 ? "the same as usual" : `${Math.abs(loadChange)}% ${loadChange > 0 ? "more" : "less"} than usual`} \u00b7 ` +
      $("#insights-basis").textContent;
  }

  // Feed: 5 up front, a few more on demand, at most 2 per kind so it stays varied.
  const perKind = {};
  const ranked = ins.cards
    .filter((c) => (perKind[c.kind] = (perKind[c.kind] || 0) + 1) <= 1)
    .slice(0, 10);
  const articleHtml = (c, extra) => `<article class="insight ${escapeHtml(c.tone || "info")}"${extra ? " data-extra hidden" : ""}>
      <h3>${escapeHtml(c.title)}</h3><p>${escapeHtml(c.body)}</p>
      <span class="tag">${c.reliability === "timing" ? "From visit timestamps" : "Uses estimated time"}</span></article>`;
  $("#insight-feed").innerHTML = ranked.length
    ? ranked.map((c, i) => articleHtml(c, i >= 5)).join("")
    : '<p class="empty">Browse a little more — insights appear once there are a few days of data.</p>';
  const more = $("#insight-more");
  more.hidden = ranked.length <= 5;
  more.dataset.open = "0";
  more.textContent = `Show ${ranked.length - 5} more`;
  more.onclick = () => {
    const open = more.dataset.open !== "1";
    $$("#insight-feed [data-extra]").forEach((el) => (el.hidden = !open));
    more.dataset.open = open ? "1" : "0";
    more.textContent = open ? "Show fewer" : `Show ${ranked.length - 5} more`;
  };

  // Forecast: one sentence + chart.
  const fc = ins.forecast;
  const history = ins.completeSeries.slice(-28);
  const summary = $("#forecast-summary");
  if (!fc) {
    $("#forecast-caption").textContent = "";
    summary.innerHTML = '<p class="muted">Needs at least a week of complete days to project.</p>';
    renderForecast($("#forecast-chart"), history, null);
  } else {
    const week = sum(fc.points, (p) => p.value);
    const last = sum(history.slice(-7), (p) => p.seconds);
    $("#forecast-caption").textContent = "next 7 days";
    summary.innerHTML = `<p class="forecast-summary">Next week looks like <span class="figure">${formatDuration(week)}</span>${
      last > 0
        ? ` (${week >= last ? "up" : "down"} ${Math.abs(Math.round(((week - last) / last) * 100))}% on last week)`
        : ""
    }.</p>`;
    renderForecast($("#forecast-chart"), history, fc);
  }
}

function listOrEmpty(items, empty) {
  return items.length ? `<ul class="mini-list">${items.join("")}</ul>` : `<p class="empty">${empty}</p>`;
}

function renderHabits() {
  const ins = state.insights;
  if (!ins) return;

  // Routines: fixed-time habits first, then time-of-day sites, no repeats.
  const seen = new Set();
  const routines = [];
  for (const h of ins.habits) {
    seen.add(h.domain);
    routines.push(
      `<li><span>${escapeHtml(h.domain)}</span><span class="sub">${hourLabel(h.startHour)}–${hourLabel(h.endHour)} · ${Math.round(h.coverage * 100)}% of days</span></li>`
    );
  }
  for (const p of ins.personas) {
    if (seen.has(p.domain)) continue;
    routines.push(
      `<li><span>${escapeHtml(p.domain)}</span><span class="sub">${Math.round(p.share * 100)}% between ${hourLabel(p.startHour)}–${hourLabel(p.endHour)}</span></li>`
    );
  }
  $("#habit-loops").innerHTML = listOrEmpty(routines.slice(0, 5), "No fixed routines yet — needs a few weeks of data.");

  $("#chains").innerHTML = listOrEmpty(
    ins.transitions.slice(0, 4).map(
      (t) =>
        `<li><span>${escapeHtml(t.from)} → ${escapeHtml(t.to)}</span><span class="sub">${Math.round(t.prob * 100)}% of the time</span></li>`
    ),
    "No strong chains found yet."
  );

  const ss = ins.scores.sessions;
  $("#session-caption").textContent = ss.count ? `typical ${formatDuration(ss.median)}` : "";
  $("#rabbit").innerHTML = listOrEmpty(
    [...ss.rabbit]
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 4)
      .map(
        (r) =>
          `<li><span>${escapeHtml(r.domain || "mixed")}</span><span class="sub">${formatDuration(r.seconds)} · ${escapeHtml(formatDateTime(r.startedAt))}</span></li>`
      ),
    "No marathon sessions — you tend to surface regularly."
  );
  renderMomentum();
}


let toastTimer = null;

function toast(message, isError = false) {
  const element = $("#toast");
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("error", isError);
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    element.hidden = true;
  }, 2600);
}

init().catch((error) => {
  console.error(error);
  toast(`Failed to start: ${error.message}`, true);
});
