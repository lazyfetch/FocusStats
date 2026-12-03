import test from "node:test";
import assert from "node:assert/strict";
import {
  mergeDailyRows,
  mergeSessionLists,
  mergeVisitLists,
  reconcileVisits
} from "../shared/merge.js";

const at = (hour, minute, second = 0) =>
  new Date(2026, 0, 1, hour, minute, second).getTime();

test("reconcileVisits confirms only unique one-to-one matches", () => {
  const result = reconcileVisits({
    liveVisits: [
      { id: "live-1", url: "https://a.com", startedAt: at(10, 0, 20) }
    ],
    historyVisits: [
      { visitId: "h1", url: "https://a.com", visitTime: at(10, 0) }
    ]
  });
  assert.equal(result.confirmed, 1);
  assert.equal(result.possible, 0);
  assert.equal(result.historyVisits[0].dedupe, "confirmed");
  assert.equal(result.historyVisits[0].duplicateOf, "live-1");
});

test("reconcileVisits preserves ambiguous same-URL visits", () => {
  const result = reconcileVisits({
    liveVisits: [
      { id: "live-1", url: "https://a.com", startedAt: at(10, 0) }
    ],
    historyVisits: [
      { visitId: "h1", url: "https://a.com", visitTime: at(10, 0) },
      { visitId: "h2", url: "https://a.com", visitTime: at(10, 1) }
    ]
  });
  assert.equal(result.confirmed, 0);
  assert.equal(result.possible, 2);
  assert.equal(result.historyVisits.length, 2);
  assert.ok(result.historyVisits.every((visit) => visit.dedupe === "possible"));
});

test("reconcileVisits leaves distant visits untouched", () => {
  const result = reconcileVisits({
    liveVisits: [
      { id: "live-1", url: "https://a.com", startedAt: at(10, 0) }
    ],
    historyVisits: [
      { visitId: "h1", url: "https://a.com", visitTime: at(10, 10) }
    ]
  });
  assert.equal(result.confirmed, 0);
  assert.equal(result.possible, 0);
  assert.equal(result.historyVisits[0].dedupe, undefined);
});

test("mergeDailyRows keeps measured and estimated time separate", () => {
  const rows = mergeDailyRows({
    liveRows: [
      {
        key: "2026-01-01|a.com",
        date: "2026-01-01",
        domain: "a.com",
        seconds: 100,
        visits: 2,
        hours: [10, 90]
      }
    ],
    historyRows: [
      {
        key: "2026-01-01|a.com",
        date: "2026-01-01",
        domain: "a.com",
        seconds: 200,
        visits: 3,
        hours: [100, 100]
      }
    ]
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].measuredSeconds, 100);
  assert.equal(rows[0].estimatedSeconds, 200);
  assert.equal(rows[0].seconds, 300);
  assert.equal(rows[0].liveVisits, 2);
  assert.equal(rows[0].historyVisits, 3);
  assert.equal(rows[0].visits, 5);
  assert.equal(rows[0].isPartiallyEstimated, true);
  assert.equal(rows[0].hours[1], 190);
});

test("mergeDailyRows can exclude history", () => {
  const rows = mergeDailyRows({
    liveRows: [
      { date: "2026-01-01", domain: "a.com", seconds: 100, visits: 2 }
    ],
    historyRows: [
      { date: "2026-01-01", domain: "a.com", seconds: 200, visits: 3 }
    ],
    includeHistory: false
  });
  assert.equal(rows[0].measuredSeconds, 100);
  assert.equal(rows[0].estimatedSeconds, 0);
  assert.equal(rows[0].visits, 2);
});

test("mergeSessionLists and mergeVisitLists tag sources", () => {
  const sessions = mergeSessionLists({
    liveSessions: [{ id: "s1", startedAt: 1, seconds: 60 }],
    historySessions: [
      { id: "s2", startedAt: 2, seconds: 120, source: "history" }
    ]
  });
  assert.deepEqual(
    sessions.map((session) => session.source),
    ["live", "history"]
  );
  assert.equal(sessions[1].estimatedSeconds, 120);

  const visits = mergeVisitLists({
    liveVisits: [{ id: "v1", startedAt: 1, seconds: 60 }],
    historyVisits: [
      { id: "h1", startedAt: 2, seconds: 120, dedupe: "confirmed" },
      { id: "h2", startedAt: 3, seconds: 30 }
    ]
  });
  assert.deepEqual(
    visits.map((visit) => visit.id),
    ["v1", "h2"]
  );
  assert.equal(visits[1].estimatedSeconds, 30);
});
