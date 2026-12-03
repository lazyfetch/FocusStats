import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInsights,
  clusterDays,
  dailySeries,
  detectAnomalies,
  forecastDaily,
  mineTransitions,
  overnightGaps,
  summarizeSleep
} from "../shared/insights.js";
import { categorize } from "../shared/categories.js";
import { localDateKey } from "../shared/format.js";

const day = (offset) => new Date(2026, 0, 1 + offset, 12).getTime();
const key = (offset) => localDateKey(day(offset));

function row(offset, domain, seconds, hour = 10) {
  const hours = new Array(24).fill(0);
  hours[hour] = seconds;
  return { date: key(offset), domain, seconds, hours, visits: 1 };
}

test("categorize maps known domains and falls back to other", () => {
  assert.equal(categorize("www.youtube.com"), "video");
  assert.equal(categorize("music.youtube.com"), "audio");
  assert.equal(categorize("github.com"), "dev");
  assert.equal(categorize("docs.python.org"), "dev");
  assert.equal(categorize("my-random-site.xyz"), "other");
});

test("dailySeries fills gaps with zeros", () => {
  const series = dailySeries([row(0, "a.com", 60), row(3, "a.com", 120)]);
  assert.equal(series.length, 4);
  assert.deepEqual(series.map((p) => p.seconds), [60, 0, 0, 120]);
});

test("forecastDaily needs a week and learns weekday seasonality", () => {
  assert.equal(forecastDaily([{ date: key(0), seconds: 100 }]), null);
  // Jan 1 2026 is a Thursday. Weekends (offset%7 in 2,3) are 3x heavier.
  const history = [];
  for (let i = 0; i < 42; i += 1) {
    const wd = new Date(day(i)).getDay();
    history.push({ date: key(i), seconds: wd === 0 || wd === 6 ? 9000 : 3000 });
  }
  const fc = forecastDaily(history, 7);
  assert.equal(fc.points.length, 7);
  for (const p of fc.points) {
    const wd = new Date(`${p.date}T12:00:00`).getDay();
    if (wd === 0 || wd === 6) assert.ok(p.value > 6000, `weekend ${p.value}`);
    else assert.ok(p.value < 4500, `weekday ${p.value}`);
  }
  assert.ok(fc.accuracy.relative < 0.15);
});

test("detectAnomalies flags a spike but not normal variation", () => {
  const series = [];
  for (let i = 0; i < 20; i += 1) series.push({ date: key(i), seconds: 3600 + (i % 3) * 300 });
  series[10].seconds = 20000;
  const out = detectAnomalies(series);
  assert.equal(out.length, 1);
  assert.equal(out[0].date, key(10));
});

test("overnightGaps finds the longest night gap and summarizes drift", () => {
  const visits = [];
  for (let i = 0; i < 10; i += 1) {
    const bed = new Date(2026, 0, 1 + i, 23, 0).getTime() + i * 20 * 60000;
    const wake = new Date(2026, 0, 2 + i, 7, 30).getTime();
    visits.push({ startedAt: bed, seconds: 60 }, { startedAt: wake, seconds: 60 });
    visits.push({ startedAt: wake + 6 * 3600000, seconds: 60 });
  }
  const nights = overnightGaps(visits);
  assert.equal(nights.length, 10);
  const s = summarizeSleep(nights);
  assert.ok(s.medianHours > 6 && s.medianHours < 9);
  assert.ok(s.driftMinPerWeek > 100, `drift ${s.driftMinPerWeek}`);
});

test("mineTransitions surfaces a predictable A -> B chain", () => {
  const visits = [];
  for (let s = 0; s < 12; s += 1) {
    const t = day(s);
    visits.push(
      { sessionId: `s${s}`, domain: "a.com", startedAt: t },
      { sessionId: `s${s}`, domain: "b.com", startedAt: t + 1000 }
    );
  }
  const out = mineTransitions(visits);
  assert.equal(out[0].from, "a.com");
  assert.equal(out[0].to, "b.com");
  assert.equal(out[0].prob, 1);
});

test("clusterDays separates light and heavy days", () => {
  const rows = [];
  for (let i = 0; i < 30; i += 1) {
    if (i % 2) rows.push(row(i, "github.com", 3 * 3600, 10), row(i, "x.com", 3600, 14));
    else rows.push(row(i, "reddit.com", 1200, 23));
  }
  const clusters = clusterDays(rows, 2);
  assert.equal(clusters.length, 2);
  assert.ok(clusters.some((c) => c.avgSeconds > 3 * 3600));
});

test("buildInsights returns scores, cards and a forecast from 5 weeks of data", () => {
  const rows = [];
  const visits = [];
  const sessions = [];
  const now = day(40);
  for (let i = 0; i < 40; i += 1) {
    rows.push(row(i, "github.com", 5400, 10), row(i, "reddit.com", 1800, 23));
    sessions.push({
      id: `s${i}`,
      startedAt: day(i),
      seconds: 3600,
      domains: { "github.com": 3000, "x.com": 600 },
      visitCount: 5
    });
    visits.push({ sessionId: `s${i}`, domain: "github.com", startedAt: day(i), seconds: 3000 });
  }
  const result = buildInsights({ daily: rows, sessions, visits, now });
  assert.ok(result.scores.focus >= 0 && result.scores.focus <= 100);
  assert.ok(result.forecast.points.length === 7);
  assert.ok(result.cards.length > 0);
  assert.ok(result.categories.find((c) => c.id === "dev"));
});
