// Pure analytics over merged (measured + estimated) browsing data.
// Nothing here touches the DOM, IndexedDB or chrome.* so it is fully testable.
//
// Reliability model: visit *timestamps* from Chrome history are real; only
// *durations* are estimated. Insights are tagged accordingly so the UI can say
// which ones are solid ("timing") and which lean on estimated time ("duration").

import { categorize, categoryMeta, isLocalHost } from "./categories.js";
import {
  addDays,
  dateKeyToDate,
  formatDuration,
  localDateKey,
  startOfDay
} from "./format.js";

const DAY_MS = 86400000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ---------- small numeric helpers ----------

const num = (v) => (Number.isFinite(v) ? v : 0);
export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const sumOf = (list) => list.reduce((t, v) => t + num(v), 0);
export const mean = (list) => (list.length ? sumOf(list) / list.length : 0);

export function quantile(list, q) {
  if (!list.length) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
export const median = (list) => quantile(list, 0.5);

export function stdev(list) {
  if (list.length < 2) return 0;
  const m = mean(list);
  return Math.sqrt(sumOf(list.map((v) => (v - m) ** 2)) / (list.length - 1));
}

function linreg(ys) {
  const n = ys.length;
  if (n < 2) return { slope: 0, intercept: ys[0] || 0 };
  const mx = (n - 1) / 2;
  const my = mean(ys);
  let nu = 0;
  let de = 0;
  for (let i = 0; i < n; i += 1) {
    nu += (i - mx) * (ys[i] - my);
    de += (i - mx) ** 2;
  }
  const slope = de ? nu / de : 0;
  return { slope, intercept: my - slope * mx };
}

export function hourLabel(hour) {
  const h = ((Math.round(hour) % 24) + 24) % 24;
  const suffix = h >= 12 ? "pm" : "am";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}${suffix}`;
}

export function clockLabel(minutesOfDay) {
  const m = ((Math.round(minutesOfDay) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  const suffix = h >= 12 ? "pm" : "am";
  return `${h % 12 === 0 ? 12 : h % 12}:${mm}${suffix}`;
}

const pct = (v) => `${Math.round(v * 100)}%`;
const weekdayOf = (dateKey) => dateKeyToDate(dateKey).getDay();

// ---------- series ----------

export function dailySeries(daily, { endDate = null, days = null } = {}) {
  const totals = new Map();
  for (const row of daily) {
    totals.set(row.date, (totals.get(row.date) || 0) + num(row.seconds));
  }
  const keys = [...totals.keys()].sort();
  if (!keys.length) return [];
  const end = endDate || keys[keys.length - 1];
  let start = keys[0];
  if (days) {
    const s = localDateKey(addDays(dateKeyToDate(end).getTime(), -(days - 1)));
    if (s > start) start = s;
  }
  const out = [];
  let cur = dateKeyToDate(start);
  const last = dateKeyToDate(end);
  let guard = 0;
  while (cur <= last && guard < 5000) {
    const key = localDateKey(cur.getTime());
    out.push({ date: key, seconds: totals.get(key) || 0 });
    cur = new Date(cur);
    cur.setDate(cur.getDate() + 1);
    guard += 1;
  }
  return out;
}

// ---------- forecasting ----------

function fitForecast(history, horizon) {
  const n = history.length;
  const values = history.map((h) => h.seconds);
  const { slope: rawSlope, intercept } = linreg(values);
  const m = mean(values);
  // Damp the trend so a short burst cannot extrapolate into nonsense.
  const maxSlope = (m * 0.5) / Math.max(horizon, 1);
  const slope = Math.max(-maxSlope, Math.min(maxSlope, rawSlope));
  const trendAt = (i) => Math.max(0, intercept + slope * i);

  const factors = new Array(7).fill(0);
  const counts = new Array(7).fill(0);
  for (let i = 0; i < n; i += 1) {
    const wd = weekdayOf(history[i].date);
    factors[wd] += values[i] / (trendAt(i) || 1);
    counts[wd] += 1;
  }
  const raw = factors.map((s, wd) => (counts[wd] ? s / counts[wd] : 1));
  const fm = mean(raw) || 1;
  // Shrink seasonality toward 1 when each weekday has few samples.
  const seasonal = raw.map((v, wd) => {
    const w = clamp(counts[wd] / 4, 0, 1);
    return 1 + ((v / fm) - 1) * w;
  });

  let rss = 0;
  for (let i = 0; i < n; i += 1) {
    const p = trendAt(i) * seasonal[weekdayOf(history[i].date)];
    rss += (values[i] - p) ** 2;
  }
  const sigma = Math.sqrt(rss / Math.max(1, n - 2));

  const last = dateKeyToDate(history[n - 1].date);
  const points = [];
  for (let step = 1; step <= horizon; step += 1) {
    const d = new Date(last);
    d.setDate(d.getDate() + step);
    const center = Math.max(0, trendAt(n - 1 + step) * seasonal[d.getDay()]);
    const spread = 1.28 * sigma * Math.sqrt(1 + step / 7);
    points.push({
      date: localDateKey(d.getTime()),
      value: center,
      low: Math.max(0, center - spread),
      high: center + spread
    });
  }
  return { points, slope: rawSlope, dampedSlope: slope, sigma, seasonal };
}

/**
 * Weekday-seasonal linear-trend forecast with a prediction band and a
 * walk-forward backtest so the user can see how far to trust it.
 */
export function forecastDaily(history, horizon = 7) {
  const hist = history.slice(-56);
  if (hist.length < 7) return null;
  const fit = fitForecast(hist, horizon);

  let accuracy = null;
  if (hist.length >= 21) {
    const holdout = 7;
    const train = hist.slice(0, -holdout);
    const test = hist.slice(-holdout);
    const back = fitForecast(train, holdout);
    let abs = 0;
    let tot = 0;
    test.forEach((point, i) => {
      abs += Math.abs(point.seconds - back.points[i].value);
      tot += point.seconds;
    });
    accuracy = { mae: abs / holdout, relative: tot ? abs / tot : null };
  }
  return { ...fit, accuracy, basis: hist.length };
}

// ---------- sleep / offline window ----------

/**
 * Longest overnight silence between consecutive browsing events per night.
 * This is when the browser (almost certainly the person) was away, i.e. a
 * proxy for sleep. Uses real visit timestamps, so it holds even for imported
 * history.
 */
export function overnightGaps(visits, { minGapHours = 3.5 } = {}) {
  const stamps = [];
  for (const v of visits) {
    if (!Number.isFinite(v.startedAt)) continue;
    stamps.push(v.startedAt);
    const end = v.endedAt ?? v.startedAt + num(v.seconds) * 1000;
    if (end > v.startedAt) stamps.push(end);
  }
  stamps.sort((a, b) => a - b);

  const best = new Map();
  for (let i = 1; i < stamps.length; i += 1) {
    const gap = stamps[i] - stamps[i - 1];
    if (gap < minGapHours * 3600000) continue;
    const bedHour = new Date(stamps[i - 1]).getHours();
    const wakeHour = new Date(stamps[i]).getHours();
    const bedOk = bedHour >= 19 || bedHour < 7;
    const wakeOk = wakeHour >= 3 && wakeHour < 15;
    if (!bedOk || !wakeOk) continue;
    const night = localDateKey(stamps[i - 1] - 6 * 3600000);
    const cur = best.get(night);
    if (!cur || gap > cur.gap) best.set(night, { night, bed: stamps[i - 1], wake: stamps[i], gap });
  }

  return [...best.values()]
    .sort((a, b) => (a.night < b.night ? -1 : 1))
    .map((n) => {
      const bd = new Date(n.bed);
      const wd = new Date(n.wake);
      return {
        night: n.night,
        bed: n.bed,
        wake: n.wake,
        hours: n.gap / 3600000,
        // minutes since 18:00 so midnight does not wrap the average
        bedMin: (bd.getHours() * 60 + bd.getMinutes() - 18 * 60 + 1440) % 1440,
        wakeMin: wd.getHours() * 60 + wd.getMinutes(),
        weekend: [5, 6].includes(new Date(n.bed - 6 * 3600000).getDay())
      };
    });
}

export function summarizeSleep(nights) {
  if (nights.length < 4) return null;
  const bed = nights.map((n) => n.bedMin);
  const wake = nights.map((n) => n.wakeMin);
  const hours = nights.map((n) => n.hours);
  const wk = nights.filter((n) => n.weekend);
  const wd = nights.filter((n) => !n.weekend);
  const recent = nights.slice(-14);
  const slopePerNight = recent.length >= 7 ? linreg(recent.map((n) => n.bedMin)).slope : 0;
  return {
    nights: nights.length,
    medianBed: (median(bed) + 18 * 60) % 1440,
    medianWake: median(wake),
    medianHours: median(hours),
    bedSd: stdev(bed),
    wakeSd: stdev(wake),
    socialJetLag:
      wk.length >= 2 && wd.length >= 2
        ? median(wk.map((n) => n.bedMin)) - median(wd.map((n) => n.bedMin))
        : null,
    driftMinPerWeek: slopePerNight * 7
  };
}

// ---------- anomalies, habits, transitions ----------

export function detectAnomalies(series, { minSeconds = 1800 } = {}) {
  const active = series.filter((p) => p.seconds > 0);
  if (active.length < 10) return [];
  const vals = active.map((p) => p.seconds);
  const med = median(vals);
  const mad = median(vals.map((v) => Math.abs(v - med))) * 1.4826 || stdev(vals) || 1;
  return active
    .map((p) => ({ ...p, z: (p.seconds - med) / mad, ratio: med ? p.seconds / med : 0 }))
    .filter((p) => p.z >= 2.5 && p.ratio >= 1.6 && p.seconds >= minSeconds)
    .sort((a, b) => b.z - a.z);
}

export function findHabitLoops(visits, { activeDays, minDays = 5 } = {}) {
  const byDomain = new Map();
  for (const v of visits) {
    if (!v.domain || !Number.isFinite(v.startedAt)) continue;
    let e = byDomain.get(v.domain);
    if (!e) {
      e = { domain: v.domain, days: new Set(), hours: new Array(24).fill(0), n: 0 };
      byDomain.set(v.domain, e);
    }
    const d = new Date(v.startedAt);
    e.days.add(localDateKey(v.startedAt));
    e.hours[d.getHours()] += 1;
    e.n += 1;
  }
  const out = [];
  for (const e of byDomain.values()) {
    if (e.days.size < minDays) continue;
    const coverage = e.days.size / Math.max(activeDays, 1);
    if (coverage < 0.35) continue;
    let bestStart = 0;
    let best = 0;
    for (let s = 0; s < 24; s += 1) {
      const t = e.hours[s] + e.hours[(s + 1) % 24] + e.hours[(s + 2) % 24];
      if (t > best) {
        best = t;
        bestStart = s;
      }
    }
    const concentration = best / e.n;
    if (concentration < 0.5) continue;
    out.push({
      domain: e.domain,
      days: e.days.size,
      coverage,
      startHour: bestStart,
      endHour: (bestStart + 3) % 24,
      concentration,
      score: coverage * concentration
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 8);
}

export function domainTimeOfDay(daily, { minSeconds = 3600 } = {}) {
  const byDomain = new Map();
  for (const row of daily) {
    let e = byDomain.get(row.domain);
    if (!e) {
      e = { domain: row.domain, hours: new Array(24).fill(0), seconds: 0 };
      byDomain.set(row.domain, e);
    }
    for (let h = 0; h < 24; h += 1) e.hours[h] += num(row.hours?.[h]);
    e.seconds += num(row.seconds);
  }
  const out = [];
  for (const e of byDomain.values()) {
    if (e.seconds < minSeconds) continue;
    const total = sumOf(e.hours) || 1;
    let bestStart = 0;
    let best = 0;
    for (let s = 0; s < 24; s += 1) {
      const t = e.hours[s] + e.hours[(s + 1) % 24] + e.hours[(s + 2) % 24] + e.hours[(s + 3) % 24];
      if (t > best) {
        best = t;
        bestStart = s;
      }
    }
    const share = best / total;
    if (share >= 0.6) {
      out.push({
        domain: e.domain,
        seconds: e.seconds,
        startHour: bestStart,
        endHour: (bestStart + 4) % 24,
        share
      });
    }
  }
  return out.sort((a, b) => b.share * Math.log(b.seconds) - a.share * Math.log(a.seconds));
}

/** P(next site | current site) inside a session, for pairs seen often enough. */
export function mineTransitions(visits, { minCount = 6, minProb = 0.35 } = {}) {
  const bySession = new Map();
  for (const v of visits) {
    if (!v.sessionId) continue;
    if (!bySession.has(v.sessionId)) bySession.set(v.sessionId, []);
    bySession.get(v.sessionId).push(v);
  }
  const pair = new Map();
  const from = new Map();
  for (const list of bySession.values()) {
    list.sort((a, b) => a.startedAt - b.startedAt);
    let prev = null;
    for (const v of list) {
      if (prev && v.domain !== prev) {
        const key = `${prev}\u0000${v.domain}`;
        pair.set(key, (pair.get(key) || 0) + 1);
        from.set(prev, (from.get(prev) || 0) + 1);
      }
      prev = v.domain;
    }
  }
  const out = [];
  for (const [key, count] of pair) {
    const [a, b] = key.split("\u0000");
    const prob = count / from.get(a);
    if (count >= minCount && prob >= minProb && from.get(a) >= minCount * 1.5) {
      out.push({ from: a, to: b, count, prob });
    }
  }
  return out.sort((x, y) => y.prob * Math.log(y.count + 1) - x.prob * Math.log(x.count + 1)).slice(0, 8);
}

export function transitionMix(visits) {
  const mix = { intentional: 0, followed: 0, search: 0, reload: 0, other: 0, total: 0 };
  for (const v of visits) {
    const t = v.transition;
    if (!t) continue;
    mix.total += 1;
    if (t === "typed" || t === "auto_bookmark" || t === "keyword") mix.intentional += 1;
    else if (t === "link") mix.followed += 1;
    else if (t === "generated" || t === "keyword_generated" || t === "form_submit") mix.search += 1;
    else if (t === "reload") mix.reload += 1;
    else mix.other += 1;
  }
  return mix;
}

// ---------- sessions ----------

export function sessionStats(sessions) {
  const live = sessions.filter((s) => num(s.seconds) > 0);
  const lens = live.map((s) => s.seconds);
  const total = sumOf(lens);
  const deep = live.filter((s) => s.seconds >= 20 * 60);
  const buckets = [
    { label: "<2m", max: 120 },
    { label: "2–5m", max: 300 },
    { label: "5–15m", max: 900 },
    { label: "15–30m", max: 1800 },
    { label: "30–60m", max: 3600 },
    { label: "1h+", max: Infinity }
  ].map((b) => ({ ...b, count: 0, seconds: 0 }));
  for (const s of live) {
    const b = buckets.find((x) => s.seconds < x.max);
    b.count += 1;
    b.seconds += s.seconds;
  }
  const p90 = quantile(lens, 0.9);
  const rabbit = live
    .filter((s) => s.seconds >= Math.max(p90, 45 * 60))
    .map((s) => {
      const top = Object.entries(s.domains || {}).sort((a, b) => b[1] - a[1])[0];
      return { startedAt: s.startedAt, seconds: s.seconds, domain: top?.[0] || null, visitCount: s.visitCount };
    });
  return {
    count: live.length,
    total,
    median: median(lens),
    p90,
    longest: lens.length ? Math.max(...lens) : 0,
    deepShare: total ? sumOf(deep.map((s) => s.seconds)) / total : 0,
    deepCount: deep.length,
    buckets,
    rabbit
  };
}

// ---------- distributions ----------

export function hourProfile(daily) {
  const hours = new Array(24).fill(0);
  for (const row of daily) for (let h = 0; h < 24; h += 1) hours[h] += num(row.hours?.[h]);
  return hours;
}

export function weekdayProfile(series) {
  const sums = new Array(7).fill(0);
  const counts = new Array(7).fill(0);
  for (const p of series) {
    const wd = weekdayOf(p.date);
    sums[wd] += p.seconds;
    counts[wd] += 1;
  }
  return sums.map((s, i) => ({ weekday: i, total: s, avg: counts[i] ? s / counts[i] : 0, days: counts[i] }));
}

export function categoryBreakdown(daily) {
  const map = new Map();
  for (const row of daily) {
    const id = categorize(row.domain);
    map.set(id, (map.get(id) || 0) + num(row.seconds));
  }
  const total = sumOf([...map.values()]) || 1;
  return [...map.entries()]
    .map(([id, seconds]) => ({ id, ...categoryMeta(id), seconds, share: seconds / total }))
    .sort((a, b) => b.seconds - a.seconds);
}

/** Weekly stacked category series for the trend-by-category chart. */
export function weeklyCategorySeries(daily, weeks = 12) {
  if (!daily.length) return { weeks: [], categories: [] };
  const lastDate = daily.reduce((m, r) => (r.date > m ? r.date : m), "");
  const endMonday = (() => {
    const d = dateKeyToDate(lastDate);
    const shift = (d.getDay() + 6) % 7;
    return startOfDay(d.getTime() - shift * DAY_MS);
  })();
  const starts = [];
  for (let i = weeks - 1; i >= 0; i -= 1) starts.push(addDays(endMonday, -7 * i));
  const buckets = starts.map((s) => ({ start: s, key: localDateKey(s), byCat: {} }));
  for (const row of daily) {
    const t = dateKeyToDate(row.date).getTime();
    let idx = -1;
    for (let i = buckets.length - 1; i >= 0; i -= 1) {
      if (t >= buckets[i].start) {
        idx = i;
        break;
      }
    }
    if (idx < 0 || t >= buckets[idx].start + 7 * DAY_MS) continue;
    const id = categorize(row.domain);
    buckets[idx].byCat[id] = (buckets[idx].byCat[id] || 0) + num(row.seconds);
  }
  const used = new Set();
  buckets.forEach((b) => Object.keys(b.byCat).forEach((k) => used.add(k)));
  return {
    weeks: buckets,
    categories: [...used]
      .map((id) => categoryMeta(id))
      .sort((a, b) => sumOf(buckets.map((x) => x.byCat[b.id] || 0)) - sumOf(buckets.map((x) => x.byCat[a.id] || 0)))
  };
}

// ---------- day-type clustering (k-means) ----------

function dayVectors(daily) {
  const byDate = new Map();
  for (const row of daily) {
    let d = byDate.get(row.date);
    if (!d) {
      d = { date: row.date, seconds: 0, domains: new Set(), night: 0, cats: {} };
      byDate.set(row.date, d);
    }
    d.seconds += num(row.seconds);
    d.domains.add(row.domain);
    for (let h = 0; h < 24; h += 1) if (h >= 23 || h < 5) d.night += num(row.hours?.[h]);
    const c = categorize(row.domain);
    d.cats[c] = (d.cats[c] || 0) + num(row.seconds);
  }
  return [...byDate.values()].filter((d) => d.seconds >= 600);
}

export function clusterDays(daily, k = 3) {
  const days = dayVectors(daily);
  if (days.length < 12) return [];
  const feat = (d) => {
    const total = d.seconds || 1;
    const leisure = sumOf(["social", "video", "games", "audio"].map((c) => d.cats[c] || 0)) / total;
    const focus = sumOf(["work", "dev", "learn", "ai"].map((c) => d.cats[c] || 0)) / total;
    return [Math.log1p(d.seconds / 60), d.night / total, Math.log1p(d.domains.size), leisure, focus];
  };
  const raw = days.map(feat);
  const dims = raw[0].length;
  const mu = Array.from({ length: dims }, (_, j) => mean(raw.map((r) => r[j])));
  const sd = Array.from({ length: dims }, (_, j) => stdev(raw.map((r) => r[j])) || 1);
  const X = raw.map((r) => r.map((v, j) => (v - mu[j]) / sd[j]));
  const dist = (a, b) => Math.sqrt(sumOf(a.map((v, j) => (v - b[j]) ** 2)));

  // deterministic farthest-first initialisation
  const centroids = [X[0].slice()];
  while (centroids.length < k) {
    let far = 0;
    let farD = -1;
    X.forEach((x, i) => {
      const dmin = Math.min(...centroids.map((c) => dist(x, c)));
      if (dmin > farD) {
        farD = dmin;
        far = i;
      }
    });
    centroids.push(X[far].slice());
  }
  let assign = new Array(X.length).fill(0);
  for (let iter = 0; iter < 25; iter += 1) {
    const next = X.map((x) => {
      let b = 0;
      let bd = Infinity;
      centroids.forEach((c, i) => {
        const d = dist(x, c);
        if (d < bd) {
          bd = d;
          b = i;
        }
      });
      return b;
    });
    const changed = next.some((v, i) => v !== assign[i]);
    assign = next;
    for (let c = 0; c < k; c += 1) {
      const members = X.filter((_, i) => assign[i] === c);
      if (members.length) centroids[c] = centroids[c].map((_, j) => mean(members.map((m) => m[j])));
    }
    if (!changed && iter > 0) break;
  }

  const overallMean = mean(days.map((d) => d.seconds));
  const clusters = [];
  for (let c = 0; c < k; c += 1) {
    const members = days.filter((_, i) => assign[i] === c);
    if (members.length < 3) continue;
    const cats = {};
    members.forEach((d) => Object.entries(d.cats).forEach(([id, s]) => (cats[id] = (cats[id] || 0) + s)));
    const catTotal = sumOf(Object.values(cats)) || 1;
    const topCat = Object.entries(cats).sort((a, b) => b[1] - a[1]).filter(([id]) => id !== "other")[0];
    const avg = mean(members.map((d) => d.seconds));
    const nightShare = sumOf(members.map((d) => d.night)) / (sumOf(members.map((d) => d.seconds)) || 1);
    const wdCount = new Array(7).fill(0);
    members.forEach((d) => (wdCount[weekdayOf(d.date)] += 1));
    const weekendShare = (wdCount[0] + wdCount[6]) / members.length;
    let name;
    if (avg > overallMean * 1.4) name = "Marathon day";
    else if (avg < overallMean * 0.6) name = "Light day";
    else name = "Typical day";
    if (nightShare > 0.2) name = `Night-owl ${name.toLowerCase()}`;
    clusters.push({
      name,
      days: members.length,
      share: members.length / days.length,
      avgSeconds: avg,
      nightShare,
      weekendShare,
      topCategory: topCat ? categoryMeta(topCat[0]) : null,
      topCategoryShare: topCat ? topCat[1] / catTotal : 0,
      weekdays: wdCount
    });
  }
  return clusters.sort((a, b) => b.days - a.days);
}

// ---------- domain trends ----------

export function domainTrends(daily, { windowDays = 14, now = Date.now() } = {}) {
  const cut = localDateKey(addDays(startOfDay(now), -(windowDays - 1)));
  const prevCut = localDateKey(addDays(startOfDay(now), -(windowDays * 2 - 1)));
  const cur = new Map();
  const prev = new Map();
  for (const row of daily) {
    if (row.date >= cut) cur.set(row.domain, (cur.get(row.domain) || 0) + num(row.seconds));
    else if (row.date >= prevCut) prev.set(row.domain, (prev.get(row.domain) || 0) + num(row.seconds));
  }
  const out = [];
  for (const d of new Set([...cur.keys(), ...prev.keys()])) {
    const a = cur.get(d) || 0;
    const b = prev.get(d) || 0;
    const delta = a - b;
    if (Math.abs(delta) < 900) continue;
    out.push({ domain: d, now: a, before: b, delta, ratio: b ? a / b : null, isNew: b === 0 });
  }
  return out.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
}

// ---------- scores ----------

function rollingMeans(series, w = 7) {
  const out = [];
  for (let i = w - 1; i < series.length; i += 1) {
    out.push(mean(series.slice(i - w + 1, i + 1).map((p) => p.seconds)));
  }
  return out;
}

export function computeScores({ series, sessions, daily, nights }) {
  const ss = sessionStats(sessions);
  const hours = hourProfile(daily);
  const total = sumOf(hours) || 1;
  const late = sumOf(hours.slice(23)) + sumOf(hours.slice(0, 5));

  // Focus: depth of sessions, length of a typical session, low context switching.
  let switchPerHour = 0;
  const withTime = sessions.filter((s) => s.seconds > 60);
  if (withTime.length) {
    const sw = sumOf(withTime.map((s) => Math.max(0, Object.keys(s.domains || {}).length - 1)));
    switchPerHour = sw / (sumOf(withTime.map((s) => s.seconds)) / 3600);
  }
  const focus = ss.count
    ? Math.round(
        100 *
          (0.4 * clamp(ss.deepShare / 0.5) +
            0.3 * clamp(ss.median / 900) +
            0.3 * (1 - clamp(switchPerHour / 25)))
      )
    : null;

  // Consistency: steady daily volume + steady bedtime.
  const active = series.filter((p) => p.seconds > 0).map((p) => p.seconds);
  let consistency = null;
  if (active.length >= 7) {
    const cv = stdev(active) / (mean(active) || 1);
    const volume = 1 - clamp(cv / 1.2);
    const bed = nights && nights.length >= 5 ? 1 - clamp(stdev(nights.map((n) => n.bedMin)) / 150) : null;
    consistency = Math.round(100 * (bed == null ? volume : 0.5 * volume + 0.5 * bed));
  }

  // Load: this week's average vs *your own* history (percentile, like HRV baseline).
  let load = null;
  const rolls = rollingMeans(series, 7);
  if (rolls.length >= 8) {
    const recent = rolls[rolls.length - 1];
    const below = rolls.filter((v) => v <= recent).length;
    load = { score: Math.round((below / rolls.length) * 100), recent, baseline: median(rolls) };
  }

  const cats = categoryBreakdown(daily);
  const share = (ids) => sumOf(cats.filter((c) => ids.includes(c.id)).map((c) => c.share));
  const purposeful = share(["work", "dev", "learn", "ai"]);
  const leisure = share(["social", "video", "games", "audio"]);

  return {
    focus,
    consistency,
    load,
    nightShare: late / total,
    purposeful,
    leisure,
    switchPerHour,
    sessions: ss
  };
}

// ---------- insight cards ----------

const tone = { good: "good", warn: "warn", info: "info" };

function card(id, kind, reliability, title, body, extra = {}) {
  return { id, kind, reliability, title, body, ...extra };
}

export function buildInsights({ daily, sessions, visits = [], now = Date.now(), estimatedShare = 0 }) {
  const todayKey = localDateKey(now);
  const complete = dailySeries(daily, { endDate: localDateKey(addDays(startOfDay(now), -1)) });
  const completeDays = complete.filter((p) => p.date < todayKey);
  const seriesAll = dailySeries(daily, { endDate: todayKey });
  const activeDays = seriesAll.filter((p) => p.seconds > 0).length;

  const nights = overnightGaps(visits);
  const sleep = summarizeSleep(nights);
  const scores = computeScores({ series: completeDays, sessions, daily, nights });
  const forecast = forecastDaily(completeDays, 7);
  const anomalies = detectAnomalies(completeDays);
  const habits = findHabitLoops(visits, { activeDays }).filter((h) => !isLocalHost(h.domain));
  const personas = domainTimeOfDay(daily).filter((p) => !isLocalHost(p.domain));
  const transitions = mineTransitions(visits).filter(
    (t) => !isLocalHost(t.from) && !isLocalHost(t.to)
  );
  const mix = transitionMix(visits);
  const clusters = clusterDays(daily);
  const trends = domainTrends(daily, { now }).filter((t) => !isLocalHost(t.domain));
  const categories = categoryBreakdown(daily);
  const weekday = weekdayProfile(completeDays);
  const hours = hourProfile(daily);
  const ss = scores.sessions;

  const cards = [];
  const total = sumOf(daily.map((r) => r.seconds)) || 1;

  // 2. Anomalous days
  if (anomalies.length) {
    const top = anomalies[0];
    const dt = dateKeyToDate(top.date);
    cards.push(
      card(
        "anomaly",
        "outlier",
        "duration",
        `${WEEKDAYS[dt.getDay()]} ${top.date.slice(5)} was an outlier`,
        `${formatDuration(top.seconds)} of browsing, ${top.ratio.toFixed(1)}× your typical day. ${
          anomalies.length > 1 ? `${anomalies.length - 1} other day${anomalies.length > 2 ? "s" : ""} stood out too.` : ""
        }`,
        { tone: tone.warn, weight: 80 }
      )
    );
  }

  // 3. Weekday vs weekend
  const wkEnd = weekday.filter((w) => w.weekday === 0 || w.weekday === 6);
  const wkDay = weekday.filter((w) => w.weekday > 0 && w.weekday < 6);
  const avgEnd = mean(wkEnd.filter((w) => w.days).map((w) => w.avg));
  const avgDay = mean(wkDay.filter((w) => w.days).map((w) => w.avg));
  if (avgEnd && avgDay && completeDays.length >= 14) {
    const r = avgEnd / avgDay;
    if (r >= 1.3 || r <= 0.7) {
      cards.push(
        card(
          "weekend",
          "rhythm",
          "duration",
          r >= 1 ? "Weekends are your heavy browsing days" : "You browse more on weekdays",
          `Average ${formatDuration(avgEnd)} per weekend day versus ${formatDuration(avgDay)} on weekdays (${r.toFixed(1)}×).`,
          { tone: tone.info, weight: 55 }
        )
      );
    }
  }
  // 5. Habit loops
  for (const h of habits.slice(0, 1)) {
    cards.push(
      card(
        `habit-${h.domain}`,
        "habit",
        "timing",
        `You open ${h.domain} like clockwork`,
        `On ${pct(h.coverage)} of your active days, mostly between ${hourLabel(h.startHour)} and ${hourLabel(h.endHour)}.`,
        { tone: tone.info, weight: 65 }
      )
    );
  }

  // 6. Trigger chains
  if (transitions.length) {
    const t = transitions[0];
    cards.push(
      card(
        "chain",
        "flow",
        "timing",
        `${t.from} usually leads to ${t.to}`,
        `${pct(t.prob)} of the times you leave ${t.from} within a session, you land on ${t.to} (${t.count} times).`,
        { tone: categorize(t.to) === "social" || categorize(t.to) === "video" ? tone.warn : tone.info, weight: 75 }
      )
    );
  }

  // 7. Rabbit holes
  if (ss.rabbit.length >= 2) {
    const heldTime = sumOf(ss.rabbit.map((r) => r.seconds));
    const doms = new Map();
    ss.rabbit.forEach((r) => r.domain && doms.set(r.domain, (doms.get(r.domain) || 0) + 1));
    const topDom = [...doms.entries()].sort((a, b) => b[1] - a[1])[0];
    cards.push(
      card(
        "rabbit",
        "flow",
        "duration",
        `${ss.rabbit.length} rabbit-hole sessions`,
        `Sessions longer than ${formatDuration(Math.max(ss.p90, 45 * 60))} hold ${pct(heldTime / (ss.total || 1))} of your time${
          topDom ? `, and ${topDom[0]} is behind ${topDom[1]} of them` : ""
        }.`,
        { tone: tone.warn, weight: 78 }
      )
    );
  }

  // 8. Movers
  const up = trends.find((t) => t.delta > 0 && (t.isNew || t.ratio >= 1.5));
  const down = trends.find((t) => t.delta < 0 && t.now < t.before * 0.6);
  if (up) {
    cards.push(
      card("rising", "trend", "duration", up.isNew ? `New in your life: ${up.domain}` : `${up.domain} is climbing`,
        up.isNew
          ? `${formatDuration(up.now)} in the last two weeks and nothing before that.`
          : `${formatDuration(up.now)} in the last two weeks, ${up.ratio.toFixed(1)}× the two weeks before.`,
        { tone: tone.info, weight: 68 })
    );
  }
  if (down) {
    cards.push(
      card("falling", "trend", "duration", `You're dropping ${down.domain}`,
        `Down from ${formatDuration(down.before)} to ${formatDuration(down.now)} versus the previous two weeks.`,
        { tone: tone.good, weight: 50 })
    );
  }

  // 14. Leisure vs purposeful balance
  if (scores.leisure + scores.purposeful > 0.4) {
    cards.push(
      card("mix", "behaviour", "duration",
        scores.leisure > scores.purposeful ? "Leisure outweighs work-type sites" : "Work-type sites lead",
        `${pct(scores.purposeful)} of time goes to work, dev, learning and AI sites; ${pct(scores.leisure)} goes to social, video, music and games.`,
        { tone: scores.leisure > scores.purposeful * 1.5 ? tone.warn : tone.info, weight: 92 })
    );
  }

  // ---- Personal, behaviour-focused cards ----

  // How the day starts
  const firstByDay = new Map();
  for (const v of visits) {
    if (!v.domain || isLocalHost(v.domain) || !Number.isFinite(v.startedAt)) continue;
    const hr = new Date(v.startedAt).getHours();
    if (hr < 5 || hr >= 14) continue;
    const k = localDateKey(v.startedAt);
    const cur = firstByDay.get(k);
    if (!cur || v.startedAt < cur.t) firstByDay.set(k, { t: v.startedAt, d: v.domain });
  }
  if (firstByDay.size >= 7) {
    const counts = new Map();
    firstByDay.forEach(({ d }) => counts.set(d, (counts.get(d) || 0) + 1));
    const [dom, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const share = n / firstByDay.size;
    if (share >= 0.25) {
      const cat = categorize(dom);
      const drift = ["social", "video", "news", "games"].includes(cat);
      cards.push(
        card("first-site", "start", "timing", `Your mornings start on ${dom}`,
          `${pct(share)} of the days you browse in the morning, ${dom} is the first thing you open.${
            drift ? " Starting on a feed tends to set the pace for the whole day." : ""
          }`,
          { tone: drift ? tone.warn : tone.info, weight: 89 })
      );
    }
  }

  // Do work hours stay work?
  let workHours = 0;
  let workLeisure = 0;
  for (const row of daily) {
    const wd = weekdayOf(row.date);
    if (wd === 0 || wd === 6) continue;
    const leisure = ["social", "video", "games", "audio"].includes(categorize(row.domain));
    for (let h = 9; h <= 17; h += 1) {
      const v = num(row.hours?.[h]);
      workHours += v;
      if (leisure) workLeisure += v;
    }
  }
  if (workHours >= 4 * 3600) {
    const share = workLeisure / workHours;
    if (share >= 0.25) {
      cards.push(
        card("work-leak", "work", "duration", "Work hours aren't all work",
          `${pct(share)} of your 9am–6pm weekday browsing goes to social, video, music and games — about ${formatDuration(workLeisure / Math.max(1, weekday.filter((w) => w.weekday > 0 && w.weekday < 6).reduce((t, w) => t + w.days, 0)))} a weekday.`,
          { tone: tone.warn, weight: 88 })
      );
    } else if (share <= 0.1) {
      cards.push(
        card("work-clean", "work", "duration", "You keep work hours clean",
          `Only ${pct(share)} of your 9am–6pm weekday browsing goes to social, video or games.`,
          { tone: tone.good, weight: 60 })
      );
    }
  }

  // Compulsive checking: many short visits that add up
  const perDomain = new Map();
  for (const row of daily) {
    if (isLocalHost(row.domain) || categorize(row.domain) === "search") continue;
    let e = perDomain.get(row.domain);
    if (!e) perDomain.set(row.domain, (e = { visits: 0, seconds: 0, days: new Set() }));
    e.visits += num(row.visits);
    e.seconds += num(row.seconds);
    e.days.add(row.date);
  }
  const checkers = [...perDomain.entries()]
    .map(([d, e]) => ({ d, perDay: e.visits / e.days.size, avg: e.visits ? e.seconds / e.visits : 0, daily: e.seconds / e.days.size, days: e.days.size }))
    .filter((c) => c.days >= 5 && c.perDay >= 6 && c.avg < 150)
    .sort((a, b) => b.perDay - a.perDay);
  if (checkers.length) {
    const c = checkers[0];
    cards.push(
      card("checking", "checking", "duration", `You check ${c.d} about ${Math.round(c.perDay)} times a day`,
        `Each visit is short (~${formatDuration(c.avg)}), but together it's ${formatDuration(c.daily)} a day.`,
        { tone: tone.warn, weight: 87 })
    );
  }

  // What cutting back would give you back
  const leisureDomains = [...perDomain.entries()]
    .filter(([d]) => ["social", "video", "games"].includes(categorize(d)))
    .map(([d, e]) => ({ d, weekly: (e.seconds / Math.max(1, seriesAll.length)) * 7 }))
    .sort((a, b) => b.weekly - a.weekly);
  if (leisureDomains.length && leisureDomains[0].weekly >= 2 * 3600) {
    const t = leisureDomains[0];
    cards.push(
      card("saving", "saving", "duration", `Trim ${t.d} and get hours back`,
        `You spend ~${formatDuration(t.weekly)} a week there. A third less frees ${formatDuration(t.weekly / 3)} a week — about ${Math.round((t.weekly / 3 * 52) / 3600)} hours a year.`,
        { tone: tone.info, weight: 86 })
    );
  }

  cards.sort((a, b) => b.weight - a.weight);

  return {
    scores,
    cards,
    forecast,
    sleep,
    nights,
    anomalies,
    habits,
    personas,
    transitions,
    mix,
    clusters,
    trends,
    categories,
    weekday,
    hours,
    series: seriesAll,
    completeSeries: completeDays,
    meta: {
      days: seriesAll.length,
      activeDays,
      estimatedShare,
      confidence:
        activeDays >= 21 ? "high" : activeDays >= 7 ? "medium" : "low"
    }
  };
}
