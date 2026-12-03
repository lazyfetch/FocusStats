import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDailyFeatures,
  buildDomainFeatures,
  buildSessionFeatures,
  buildTemporalFeatures
} from "../shared/features.js";

const rows = [
  {
    date: "2026-01-01",
    domain: "a.com",
    measuredSeconds: 100,
    estimatedSeconds: 50,
    liveVisits: 2,
    historyVisits: 1,
    hours: [40, 110]
  },
  {
    date: "2026-01-01",
    domain: "b.com",
    measuredSeconds: 0,
    estimatedSeconds: 30,
    liveVisits: 0,
    historyVisits: 2,
    hours: [0, 30]
  },
  {
    date: "2026-01-02",
    domain: "a.com",
    measuredSeconds: 200,
    estimatedSeconds: 0,
    liveVisits: 3,
    historyVisits: 0,
    hours: [200, 0]
  }
];

test("buildDailyFeatures groups by date with split totals", () => {
  const features = buildDailyFeatures(rows);
  assert.equal(features.length, 2);
  assert.equal(features[0].measuredSeconds, 100);
  assert.equal(features[0].estimatedSeconds, 80);
  assert.equal(features[0].seconds, 180);
  assert.equal(features[0].uniqueDomains, 2);
  assert.equal(features[0].visits, 5);
  assert.equal(features[0].isPartiallyEstimated, true);
});

test("buildDomainFeatures aggregates days and visits", () => {
  const features = buildDomainFeatures(rows);
  const a = features.find((entry) => entry.domain === "a.com");
  assert.equal(a.measuredSeconds, 300);
  assert.equal(a.estimatedSeconds, 50);
  assert.equal(a.seconds, 350);
  assert.equal(a.liveVisits, 5);
  assert.equal(a.historyVisits, 1);
  assert.equal(a.activeDays, 2);
});

test("buildTemporalFeatures keeps measured and estimated matrices separate", () => {
  const features = buildTemporalFeatures(rows);
  assert.equal(features.combined.flat().reduce((a, b) => a + b, 0), 380);
  assert.equal(features.measured.flat().reduce((a, b) => a + b, 0), 300);
  assert.equal(
    Math.round(features.estimated.flat().reduce((a, b) => a + b, 0)),
    80
  );
});

test("buildSessionFeatures derives domain switches and confidence", () => {
  const sessions = [
    {
      id: "s1",
      startedAt: new Date(2026, 0, 1, 9, 0).getTime(),
      date: "2026-01-01",
      visitCount: 3,
      measuredSeconds: 0,
      estimatedSeconds: 120,
      durationConfidence: 0.7
    }
  ];
  const visits = [
    { sessionId: "s1", domain: "a.com", seconds: 40, startedAt: 1 },
    { sessionId: "s1", domain: "b.com", seconds: 40, startedAt: 2 },
    { sessionId: "s1", domain: "a.com", seconds: 40, startedAt: 3 }
  ];
  const features = buildSessionFeatures(sessions, visits);
  assert.equal(features[0].uniqueDomains, 2);
  assert.equal(features[0].domainSwitches, 2);
  assert.equal(features[0].durationConfidence, 0.7);
  assert.equal(features[0].startHour, 9);
  assert.equal(features[0].isEstimated, true);
});
