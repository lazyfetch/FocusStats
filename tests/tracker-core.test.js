import test from "node:test";
import assert from "node:assert/strict";
import {
  beginVisit,
  checkpoint,
  closeActive,
  createState,
  groupChunksByDate,
  maybeFinalizeSession,
  sessionRecord
} from "../background/tracker-core.js";

const settings = {
  idleSeconds: 60,
  sessionGapMinutes: 5,
  excludedDomains: [],
  retentionDays: 0,
  paused: false
};

const t0 = new Date(2026, 0, 15, 10, 0, 0).getTime();

function tab(id, url, title = "Test page") {
  return { id, windowId: 1, url, title };
}

function ids(visitId, sessionId) {
  return { visitId, sessionId };
}

test("beginVisit starts a visit and session", () => {
  const result = beginVisit(
    createState(),
    tab(1, "https://example.com/a"),
    t0,
    settings,
    ids("v1", "s1")
  );

  assert.equal(result.started, true);
  assert.equal(result.state.active.id, "v1");
  assert.equal(result.state.active.domain, "example.com");
  assert.equal(result.state.active.date, "2026-01-15");
  assert.equal(result.state.active.hour, 10);
  assert.equal(result.state.session.id, "s1");
  assert.equal(result.state.session.visitCount, 1);
});

test("beginVisit ignores internal and excluded pages", () => {
  const internal = beginVisit(
    createState(),
    tab(1, "chrome://extensions"),
    t0,
    settings,
    ids("v1", "s1")
  );
  assert.equal(internal.started, false);

  const excluded = beginVisit(
    createState(),
    tab(1, "https://example.com"),
    t0,
    { ...settings, excludedDomains: ["example.com"] },
    ids("v2", "s2")
  );
  assert.equal(excluded.started, false);
});

test("checkpoint accumulates seconds, chunks and session domains", () => {
  const started = beginVisit(
    createState(),
    tab(1, "https://example.com"),
    t0,
    settings,
    ids("v1", "s1")
  );

  const cp = checkpoint(started.state, t0 + 90000);

  assert.equal(Math.round(cp.visit.seconds), 90);
  assert.equal(cp.isFirstFlush, true);
  assert.equal(Math.round(cp.deltaSeconds), 90);
  assert.equal(
    Math.round(cp.chunks.reduce((total, chunk) => total + chunk.seconds, 0)),
    90
  );
  assert.equal(Math.round(cp.session.domains["example.com"]), 90);
});

test("closeActive clears active and records last visit end", () => {
  const started = beginVisit(
    createState(),
    tab(1, "https://example.com"),
    t0,
    settings,
    ids("v1", "s1")
  );

  const cp = closeActive(started.state, t0 + 60000);

  assert.equal(cp.closed, true);
  assert.equal(cp.state.active, null);
  assert.equal(cp.state.lastVisitEndedAt, t0 + 60000);
  assert.equal(Math.round(cp.visit.seconds), 60);
});

test("sessions continue within the gap and restart after it", () => {
  const started = beginVisit(
    createState(),
    tab(1, "https://example.com"),
    t0,
    settings,
    ids("v1", "s1")
  );
  const closed = closeActive(started.state, t0 + 60000);

  const continued = beginVisit(
    closed.state,
    tab(2, "https://other.com"),
    t0 + 120000,
    settings,
    ids("v2", "s2")
  );
  assert.equal(continued.state.session.id, "s1");
  assert.equal(continued.state.session.visitCount, 2);

  const restarted = beginVisit(
    closed.state,
    tab(2, "https://other.com"),
    t0 + 60000 + 6 * 60000,
    settings,
    ids("v3", "s3")
  );
  assert.equal(restarted.state.session.id, "s3");
  assert.equal(restarted.state.session.visitCount, 1);
});

test("maybeFinalizeSession finalizes after the gap", () => {
  const state = {
    ...createState(),
    session: {
      id: "s1",
      startedAt: t0,
      lastActivityAt: t0,
      domains: { "example.com": 60 },
      visitCount: 1
    },
    lastVisitEndedAt: t0
  };

  const early = maybeFinalizeSession(state, t0 + 60000, settings);
  assert.equal(early.session, null);

  const late = maybeFinalizeSession(state, t0 + 6 * 60000, settings);
  assert.equal(late.session.id, "s1");
  assert.equal(late.state.session, null);

  const record = sessionRecord(late.session);
  assert.equal(record.date, "2026-01-15");
  assert.equal(record.seconds, 60);
});

test("groupChunksByDate groups hours and counts visit on start date", () => {
  const grouped = groupChunksByDate(
    [
      { date: "2026-01-15", hour: 23, seconds: 600 },
      { date: "2026-01-16", hour: 0, seconds: 600 }
    ],
    "2026-01-15",
    true
  );

  assert.equal(grouped.get("2026-01-15").seconds, 600);
  assert.equal(grouped.get("2026-01-15").hours[23], 600);
  assert.equal(grouped.get("2026-01-15").visits, 1);
  assert.equal(grouped.get("2026-01-16").seconds, 600);
  assert.equal(grouped.get("2026-01-16").hours[0], 600);
  assert.equal(grouped.get("2026-01-16").visits, 0);
});
