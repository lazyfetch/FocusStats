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
  heatColor,
  renderBars,
  renderColumns,
  renderForecast,
  renderHeatmap,
  renderSparkline
} from "./charts.js";

const DEFAULT_SETTINGS = {
  idleSeconds: 60,
  sessionGapMinutes: 5,
  excludedDomains: [],
  retentionDays: 0,
  paused: false,
  includeHistory: true,
  historyImportDays: 90
};

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const VIEW_META = {
  overview: { number: "01", title: "Overview" },
  sites: { number: "02", title: "Sites" },
  rhythm: { number: "03", title: "Rhythm" },
  patterns: { number: "04", title: "Patterns" },
  settings: { number: "05", title: "Settings & data" }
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

  bindEvents();
  fillSettingsForm();
  syncHistoryControls();
  renderHistoryPanel();
  await refresh();
  updateStorageUsage();
}

function bindEvents() {
  $$(".nav button").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });

  $$("[data-goto]").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.goto));
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-goto]");
    if (button) setView(button.dataset.goto);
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

  $("#sites-body").addEventListener("click", onSitesClick);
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
  $$(".nav button").forEach((button) => {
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
  if (view === "patterns") renderPatterns();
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
  renderOverview();
  renderSites();
  renderRhythm();
  renderPatterns();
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

function heatmapMatrix(rows) {
  const matrix = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const row of rows) {
    const weekday = dateKeyToDate(row.date).getDay();
    for (let hour = 0; hour < 24; hour += 1) {
      matrix[weekday][hour] += row.hours?.[hour] || 0;
    }
  }
  return matrix;
}

function weekdayTotals(rows) {
  const totals = new Array(7).fill(0);
  for (const row of rows) {
    const weekday = dateKeyToDate(row.date).getDay();
    totals[weekday] += row.seconds || 0;
  }
  return totals;
}

function hourTotals(rows) {
  const totals = new Array(24).fill(0);
  for (const row of rows) {
    for (let hour = 0; hour < 24; hour += 1) {
      totals[hour] += row.hours?.[hour] || 0;
    }
  }
  return totals;
}

function busiestWindow(hours, width = 3) {
  let bestStart = 0;
  let best = 0;
  for (let start = 0; start < 24; start += 1) {
    let total = 0;
    for (let offset = 0; offset < width; offset += 1) {
      total += hours[(start + offset) % 24] || 0;
    }
    if (total > best) {
      best = total;
      bestStart = start;
    }
  }
  return { start: bestStart, end: (bestStart + width) % 24, value: best };
}

function mean(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function combinedHistory() {
  const map = new Map();
  for (const row of [...state.livePrevDaily, ...state.liveDaily]) {
    map.set(row.date, (map.get(row.date) || 0) + (row.seconds || 0));
  }
  const todayKey = localDateKey(Date.now());
  return [...map.entries()]
    .filter(([date]) => date < todayKey)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .slice(-28)
    .map(([date, seconds]) => ({ date, seconds }));
}

function forecastNext(history, horizon = 7) {
  const n = history.length;
  if (n < 5) return null;

  const values = history.map((entry) => entry.seconds);
  const meanY = mean(values);
  const meanX = (n - 1) / 2;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i += 1) {
    numerator += (i - meanX) * (values[i] - meanY);
    denominator += (i - meanX) ** 2;
  }
  const slope = denominator ? numerator / denominator : 0;
  const intercept = meanY - slope * meanX;
  const trendAt = (index) => Math.max(0, intercept + slope * index);

  const factors = new Array(7).fill(0);
  const counts = new Array(7).fill(0);
  for (let i = 0; i < n; i += 1) {
    const weekday = dateKeyToDate(history[i].date).getDay();
    const trend = trendAt(i) || 1;
    factors[weekday] += values[i] / trend;
    counts[weekday] += 1;
  }
  const raw = factors.map((sum, weekday) =>
    counts[weekday] ? sum / counts[weekday] : 1
  );
  const factorMean = mean(raw) || 1;
  const seasonal = raw.map((value) => value / factorMean);

  let residual = 0;
  for (let i = 0; i < n; i += 1) {
    const weekday = dateKeyToDate(history[i].date).getDay();
    const predicted = trendAt(i) * seasonal[weekday];
    residual += (values[i] - predicted) ** 2;
  }
  const sigma = Math.sqrt(residual / Math.max(1, n - 2));

  const last = dateKeyToDate(history[n - 1].date);
  const points = [];
  for (let step = 1; step <= horizon; step += 1) {
    const date = new Date(last);
    date.setDate(date.getDate() + step);
    const index = n - 1 + step;
    const weekday = date.getDay();
    const center = Math.max(0, trendAt(index) * seasonal[weekday]);
    const spread = 1.28 * sigma * Math.sqrt(1 + step / 7);
    points.push({
      date: localDateKey(date.getTime()),
      value: center,
      low: Math.max(0, center - spread),
      high: center + spread
    });
  }

  return { points, slope, sigma };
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
      const cta = state.historyMeta
        ? "Browse for a minute and the ledger will fill in."
        : 'Nothing recorded in this range yet. <button type="button" class="text-link" data-goto="settings">Import Chrome history</button> to reconstruct earlier browsing.';
      lede.innerHTML = `<p class="lede-line lede-quiet">${cta}</p>`;
    } else {
      const sitesWord = domains.length === 1 ? "site" : "sites";
      const sessionsWord =
        state.sessions.length === 1 ? "session" : "sessions";
      let delta = "";
      if (prevTotal > 0) {
        const change = Math.round(((total - prevTotal) / prevTotal) * 100);
        if (Math.abs(change) < 2) {
          delta = ", about the same as the previous period";
        } else {
          delta = `, ${change > 0 ? "up" : "down"} ${Math.abs(
            change
          )}% from the previous period`;
        }
      }

      const timePhrase =
        measured > 0 && estimated > 0
          ? `<span class="figure">${escapeHtml(
              formatDuration(measured)
            )}</span> measured and <span class="figure">${escapeHtml(
              formatDuration(estimated)
            )}</span> estimated`
          : estimated > 0
          ? `about <span class="figure">${escapeHtml(
              formatDuration(estimated)
            )}</span> estimated from Chrome history`
          : `<span class="figure">${escapeHtml(formatDuration(measured))}</span>`;

      lede.innerHTML = `
        <p class="lede-line">You spent ${timePhrase} across <span class="figure">${domains.length}</span> ${sitesWord} in <span class="figure">${
          state.sessions.length
        }</span> ${sessionsWord} \u2014 about <span class="figure">${escapeHtml(
          formatDuration(perDay)
        )}</span> a day${delta}.</p>
        <p class="lede-meta">${escapeHtml(ledeSpan())}</p>
      `;
    }
  }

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
  renderColumns(
    $("#overview-trend"),
    series.map((point) => ({
      label: formatDateShort(point.date),
      value: point.seconds,
      title: `${formatDateShort(point.date)} \u2014 ${formatDuration(
        point.seconds
      )}${point.estimatedSeconds ? " (includes estimated)" : ""}`
    })),
    { emptyText: "No activity yet.", maxLabels: 15 }
  );
}

function renderSites() {
  const domains = aggregateByDomain(state.daily);
  const total = sum(domains, (entry) => entry.seconds) || 1;
  const filter = state.siteFilter.trim().toLowerCase();
  const filtered = (
    filter
      ? domains.filter((entry) => entry.domain.includes(filter))
      : domains
  ).sort((a, b) =>
    state.siteSort === "visits" ? b.visits - a.visits : b.seconds - a.seconds
  );
  const body = $("#sites-body");

  if (filtered.length === 0) {
    body.innerHTML = `<tr><td colspan="6" class="empty">No sites ${
      filter ? "match this filter" : "in this range"
    }.</td></tr>`;
    return;
  }

  body.innerHTML = filtered
    .map((entry) => {
      const timeCell =
        entry.measuredSeconds > 0 && entry.estimatedSeconds > 0
          ? `<div>${formatDuration(entry.seconds)}</div><div class="time-split">${formatDuration(
              entry.measuredSeconds
            )} live \u00b7 ${formatDuration(entry.estimatedSeconds)} est.</div>`
          : entry.estimatedSeconds > 0
          ? `~${formatDuration(entry.seconds)}`
          : formatDuration(entry.seconds);
      const visitsTitle =
        entry.estimatedSeconds > 0
          ? `${entry.liveVisits} live, ${entry.historyVisits} history`
          : `${entry.visits} visits`;
      return `
      <tr class="site-row" data-domain="${escapeHtml(entry.domain)}">
        <td><span class="site-name">${escapeHtml(entry.domain)}</span></td>
        <td class="num">${timeCell}</td>
        <td>
          <div class="share">
            <div class="share-track"><div class="share-fill" style="width:${Math.max(
              1,
              (entry.seconds / total) * 100
            )}%"></div></div>
            <span class="muted num">${formatPercent(entry.seconds, total)}</span>
          </div>
        </td>
        <td class="num" title="${escapeHtml(visitsTitle)}">${entry.visits}</td>
        <td class="num">${
          entry.visits
            ? formatDuration(entry.seconds / entry.visits)
            : "\u2014"
        }</td>
        <td class="muted num">${
          entry.lastSeen ? formatDateTime(entry.lastSeen) : "\u2014"
        }</td>
      </tr>`;
    })
    .join("");
}

function renderRhythm() {
  const total = sum(state.daily, (row) => row.seconds || 0);
  const matrix = heatmapMatrix(state.daily);
  const ordered = WEEKDAY_ORDER.map((weekday) => matrix[weekday]);

  renderHeatmap($("#heatmap"), ordered, {
    labels: WEEKDAY_ORDER.map((weekday) => WEEKDAY_LABELS[weekday]),
    emptyText: "No activity yet."
  });

  $("#heatmap-legend-scale").innerHTML = [0.05, 0.25, 0.5, 0.75, 1]
    .map(
      (ratio) =>
        `<span class="heatmap-legend-swatch" style="background:${heatColor(
          ratio
        )}"></span>`
    )
    .join("");

  const facts = $("#rhythm-facts");
  if (!total) {
    facts.innerHTML = "";
    return;
  }

  const weekday = weekdayTotals(state.daily);
  const hours = hourTotals(state.daily);
  const weekend = weekday[0] + weekday[6];
  const late =
    hours.slice(22).reduce((a, b) => a + b, 0) +
    hours.slice(0, 6).reduce((a, b) => a + b, 0);
  const stretch = busiestWindow(hours, 3);
  const windowLabel = `${String(stretch.start).padStart(2, "0")}:00\u2013${String(
    stretch.end
  ).padStart(2, "0")}:00`;

  const rows = [
    [
      "Peak window",
      windowLabel,
      `${formatPercent(stretch.value, total)} of time`
    ],
    ["Weekend", formatPercent(weekend, total), formatDuration(weekend)],
    ["Late night", formatPercent(late, total), formatDuration(late)]
  ];

  facts.innerHTML = rows
    .map(
      ([label, primary, secondary]) =>
        `<div class="fact"><dt>${label}</dt><dd>${primary}<span>${secondary}</span></dd></div>`
    )
    .join("");
}

function renderHabits() {
  const container = $("#habits");
  const sessions = state.sessions;
  const measuredSessions = state.liveSessions;
  const measuredTotal = sum(
    state.liveDaily,
    (row) => row.measuredSeconds ?? row.seconds ?? 0
  );

  if (!sessions.length) {
    container.innerHTML =
      '<p class="empty">No sessions in this range yet.</p>';
    return;
  }

  const focus = measuredSessions.filter(
    (session) => (session.seconds || 0) >= 1500
  );
  const focusSeconds = sum(focus, (session) => session.seconds || 0);
  const longest = measuredSessions.length
    ? Math.max(...measuredSessions.map((session) => session.seconds || 0))
    : 0;
  const visits = sum(state.daily, (row) => row.visits || 0);
  const pagesPerSession = visits / sessions.length;
  const activeDays = new Set(
    state.daily
      .filter((row) => (row.seconds || 0) > 0)
      .map((row) => row.date)
  ).size;
  const rangeDays = dateSeries(state.rangeInfo, state.daily).length;
  const historyOn = Boolean(state.includeHistory && state.historyMeta);

  const rows = [
    {
      label: "Focus blocks",
      value: `${focus.length} \u00b7 ${formatDuration(focusSeconds)}`,
      note: focus.length
        ? `Measured sessions of 25 minutes or more, holding ${formatPercent(
            focusSeconds,
            measuredTotal || 1
          )} of measured time. Longest ${formatDuration(longest)}.${
            historyOn ? " Imported history is excluded here." : ""
          }`
        : `No measured sessions of 25 minutes or more in this range.${
            historyOn ? " Imported history is excluded here." : ""
          }`
    },
    {
      label: "Pages per session",
      value: pagesPerSession.toFixed(1),
      note: "Average page visits before a break of five minutes or more."
    },
    {
      label: "Active days",
      value: `${activeDays} of ${rangeDays}`,
      note: "Days with any browsing in this range."
    }
  ];

  container.innerHTML = rows
    .map(
      (row) => `<div class="habit">
        <div class="habit-row">
          <span class="habit-label">${row.label}</span>
          <span class="habit-value">${row.value}</span>
        </div>
        <p class="habit-note">${row.note}</p>
      </div>`
    )
    .join("");
}

function renderForecastPanel(forecast, history) {
  const summary = $("#forecast-summary");
  const caption = $("#forecast-caption");
  const chart = $("#forecast-chart");

  if (!forecast || !forecast.points.length) {
    caption.textContent = "";
    summary.innerHTML =
      '<p class="muted">Not enough measured complete days to project yet. Keep browsing for a few days and this will fill in.</p>';
    renderForecast(chart, history, null);
    return;
  }

  const first = forecast.points[0];
  const dayLabel =
    first.date === localDateKey(Date.now()) ? "Today" : "Tomorrow";
  const week = sum(forecast.points, (point) => point.value);
  const trendWord =
    forecast.slope > 60
      ? "rising"
      : forecast.slope < -60
      ? "easing"
      : "steady";
  caption.textContent = "next 7 days \u00b7 measured days only";
  summary.innerHTML = `
    <p class="forecast-summary">${dayLabel} projects to <span class="figure">${formatDuration(
      first.value
    )}</span>, most likely between ${formatDuration(
    first.low
  )} and ${formatDuration(
    first.high
  )}. The coming week looks close to <span class="figure">${formatDuration(
    week
  )}</span>.</p>
    <p class="forecast-trend">Trend ${trendWord} \u00b7 ${
      history.length
    } complete days \u00b7 \u00b1${formatDuration(
    forecast.sigma
  )} typical error</p>
  `;
  renderForecast(chart, history.slice(-21), forecast);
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

function renderPatterns() {
  const history = combinedHistory();
  const forecast = forecastNext(history, 7);
  renderForecastPanel(forecast, history);
  renderHabits();
  renderMomentum();
}

function onSitesClick(event) {
  const row = event.target.closest("tr.site-row");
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
  state.importing = true;
  syncHistoryControls();
  const progress = $("#history-progress");
  if (progress) progress.textContent = "Starting import\u2026";

  try {
    const days = Number($("#history-days").value) || 90;
    const stats = await importHistory({
      days,
      settings: state.settings,
      onProgress: (message) => {
        if (progress) progress.textContent = message;
      }
    });
    state.historyMeta = stats;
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
