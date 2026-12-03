import test from "node:test";
import assert from "node:assert/strict";
import { reconcileVisits, mergeDailyRows } from "../shared/merge.js";
import { buildHistoryRecords } from "../background/history-core.js";

const at = (h, m, s = 0) => new Date(2026, 0, 5, h, m, s).getTime();

test("history visits already measured live are not double counted", () => {
  const liveVisits = [
    { id: "l1", url: "https://a.com/x", startedAt: at(9, 0, 2), seconds: 180 },
    { id: "l2", url: "https://b.com/y", startedAt: at(9, 3, 1), seconds: 420 }
  ];
  const liveRows = [
    { date: "2026-01-05", domain: "a.com", seconds: 180, visits: 1, hours: hours(9, 180) },
    { date: "2026-01-05", domain: "b.com", seconds: 420, visits: 1, hours: hours(9, 420) }
  ];
  const historyVisits = [
    { visitId: 1, url: "https://a.com/x", visitTime: at(9, 0) },
    { visitId: 2, url: "https://b.com/y", visitTime: at(9, 3) },
    { visitId: 3, url: "https://c.com/z", visitTime: at(9, 12) },
    { visitId: 4, url: "https://c.com/w", visitTime: at(9, 20) }
  ];

  const rec = reconcileVisits({ liveVisits, historyVisits });
  assert.equal(rec.confirmed, 2);

  const built = buildHistoryRecords(rec.historyVisits, { sessionGapMs: 5 * 60000 });
  const merged = mergeDailyRows({ liveRows, historyRows: built.daily });
  const byDomain = Object.fromEntries(merged.map((r) => [r.domain, r]));

  // a.com and b.com stay purely measured: nothing estimated is added on top.
  assert.equal(byDomain["a.com"].seconds, 180);
  assert.equal(byDomain["a.com"].estimatedSeconds, 0);
  assert.equal(byDomain["b.com"].seconds, 420);
  assert.equal(byDomain["b.com"].estimatedSeconds, 0);
  // c.com was never tracked live, so it is estimated from history only.
  assert.ok(byDomain["c.com"].estimatedSeconds > 0);
  assert.equal(byDomain["c.com"].measuredSeconds, 0);
  // Visit counts: each page counted once.
  assert.equal(
    merged.reduce((t, r) => t + r.visits, 0),
    4
  );
});

function hours(h, seconds) {
  const a = new Array(24).fill(0);
  a[h] = seconds;
  return a;
}
