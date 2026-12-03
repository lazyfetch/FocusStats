import test from "node:test";
import assert from "node:assert/strict";
import {
  buildHistoryRecords,
  compositeConfidence,
  estimateDwellScenarios
} from "../background/history-core.js";

const at = (hour, minute, second = 0, day = 1) =>
  new Date(2026, 0, day, hour, minute, second).getTime();

test("estimateDwellScenarios caps gaps and leaves the terminal visit unknown", () => {
  const visits = [
    { url: "https://a.com", visitTime: at(9, 0) },
    { url: "https://b.com", visitTime: at(9, 2) },
    { url: "https://c.com", visitTime: at(9, 10) }
  ];
  const result = estimateDwellScenarios(visits);
  assert.deepEqual(
    result.map((visit) => visit.dwellMs),
    [120000, 300000, null]
  );
  assert.deepEqual(
    result.map((visit) => visit.terminal),
    [false, false, true]
  );
  assert.deepEqual(
    result.map((visit) => visit.dwell.liberal),
    [120000, 480000, 60000]
  );
});

test("buildHistoryRecords aggregates sessions and daily rows", () => {
  const result = buildHistoryRecords(
    [
      { visitId: 1, url: "https://a.com/1", visitTime: at(9, 0) },
      { visitId: 2, url: "https://b.com/2", visitTime: at(9, 2) },
      { visitId: 3, url: "https://a.com/3", visitTime: at(9, 10) }
    ],
    { sessionGapMs: 5 * 60000 }
  );

  assert.equal(result.visits.length, 3);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0].visitCount, 3);
  assert.equal(result.sessions[0].seconds, 420);
  assert.deepEqual(result.sessions[0].domains, {
    "a.com": 120,
    "b.com": 300
  });
  assert.equal(result.stats.moderateSeconds, 420);
  assert.equal(result.stats.liberalSeconds, 660);

  const byDomain = Object.fromEntries(
    result.daily.map((row) => [row.domain, row])
  );
  assert.equal(byDomain["a.com"].seconds, 120);
  assert.equal(byDomain["a.com"].visits, 2);
  assert.equal(byDomain["b.com"].seconds, 300);
  assert.equal(byDomain["b.com"].visits, 1);
});

test("buildHistoryRecords starts a new session after the gap", () => {
  const result = buildHistoryRecords(
    [
      { visitId: 1, url: "https://a.com", visitTime: at(9, 0) },
      { visitId: 2, url: "https://a.com", visitTime: at(9, 11) }
    ],
    { sessionGapMs: 5 * 60000 }
  );
  assert.equal(result.sessions.length, 2);
});

test("buildHistoryRecords skips excluded, synced, and untrackable URLs", () => {
  const result = buildHistoryRecords(
    [
      { visitId: 1, url: "https://keep.com", visitTime: at(9, 0) },
      {
        visitId: 2,
        url: "https://synced.com",
        visitTime: at(9, 1),
        isLocal: false
      },
      { visitId: 3, url: "https://skip.com", visitTime: at(9, 2) },
      { visitId: 4, url: "chrome://settings", visitTime: at(9, 3) },
      {
        visitId: 5,
        url: "https://frame.com",
        visitTime: at(9, 4),
        transition: "auto_subframe"
      }
    ],
    {
      sessionGapMs: 5 * 60000,
      excludedDomains: ["skip.com"]
    }
  );

  assert.equal(result.visits.length, 1);
  assert.equal(result.visits[0].domain, "keep.com");
  assert.equal(result.stats.skippedSynced, 1);
  assert.equal(result.stats.skippedExcluded, 1);
  assert.deepEqual(
    result.daily.map((row) => row.domain),
    ["keep.com"]
  );
});

test("buildHistoryRecords splits dwell across midnight and keeps terminal unknown", () => {
  const result = buildHistoryRecords(
    [
      { visitId: 1, url: "https://a.com", visitTime: at(23, 59) },
      { visitId: 2, url: "https://b.com", visitTime: at(0, 1, 0, 2) }
    ],
    { sessionGapMs: 5 * 60000 }
  );

  const first = result.daily.find(
    (row) => row.date === "2026-01-01" && row.domain === "a.com"
  );
  const carried = result.daily.find(
    (row) => row.date === "2026-01-02" && row.domain === "a.com"
  );
  const terminal = result.daily.find(
    (row) => row.date === "2026-01-02" && row.domain === "b.com"
  );
  assert.equal(first.seconds, 60);
  assert.equal(first.visits, 1);
  assert.equal(carried.seconds, 60);
  assert.equal(carried.visits, 0);
  assert.equal(terminal.seconds, 0);
  assert.equal(terminal.visits, 1);

  const terminalVisit = result.visits.find(
    (visit) => visit.sourceVisitId === "2"
  );
  assert.equal(terminalVisit.durationKnown, false);
  assert.equal(terminalVisit.seconds, 0);
});

test("buildHistoryRecords exposes multidimensional confidence", () => {
  const result = buildHistoryRecords(
    [
      {
        visitId: 1,
        url: "https://a.com",
        visitTime: at(9, 0),
        transition: "link",
        isLocal: true
      },
      {
        visitId: 2,
        url: "https://b.com",
        visitTime: at(9, 3),
        transition: "typed",
        isLocal: true
      },
      { visitId: 3, url: "https://c.com", visitTime: at(9, 20) }
    ],
    { sessionGapMs: 5 * 60000 }
  );

  const dimensions = result.stats.confidence.dimensions;
  assert.ok(dimensions.locality > 0.9);
  assert.ok(dimensions.transition > 0.8);
  assert.ok(dimensions.interval > 0);
  assert.ok(dimensions.session > 0);
  assert.equal(
    result.stats.confidence.duration,
    compositeConfidence(dimensions)
  );
  assert.equal(result.stats.localityAvailable, true);
});

test("confirmed duplicates stay in raw visits but are excluded from aggregates", () => {
  const result = buildHistoryRecords(
    [
      {
        visitId: 1,
        url: "https://a.com",
        visitTime: at(9, 0),
        dedupe: "confirmed",
        duplicateOf: "live-1"
      },
      { visitId: 2, url: "https://a.com", visitTime: at(9, 5) }
    ],
    { sessionGapMs: 5 * 60000 }
  );

  assert.equal(result.visits.length, 2);
  assert.equal(result.stats.aggregatedVisits, 1);
  assert.equal(result.stats.confirmedDuplicates, 1);
  assert.equal(result.daily[0].visits, 1);
  assert.equal(result.daily[0].seconds, 0);
});
