import test from "node:test";
import assert from "node:assert/strict";
import {
  clampTitle,
  domainFromUrl,
  isExcludedDomain,
  isTrackableUrl,
  localDateKey,
  normalizeUrl,
  splitSecondsByDateHour
} from "../background/stats.js";

test("isTrackableUrl only accepts http(s) pages", () => {
  assert.equal(isTrackableUrl("https://example.com/a"), true);
  assert.equal(isTrackableUrl("http://example.com"), true);
  assert.equal(isTrackableUrl("chrome://extensions"), false);
  assert.equal(isTrackableUrl("chrome-extension://abc/dashboard.html"), false);
  assert.equal(isTrackableUrl("about:blank"), false);
  assert.equal(isTrackableUrl("view-source:https://example.com"), false);
  assert.equal(isTrackableUrl(""), false);
});

test("domainFromUrl strips www and lowercases", () => {
  assert.equal(domainFromUrl("https://WWW.Example.com/path"), "example.com");
  assert.equal(domainFromUrl("https://news.ycombinator.com"), "news.ycombinator.com");
  assert.equal(domainFromUrl("not a url"), "");
});

test("normalizeUrl removes fragments", () => {
  assert.equal(
    normalizeUrl("https://example.com/a?b=1#section"),
    "https://example.com/a?b=1"
  );
});

test("clampTitle caps long titles", () => {
  const long = "x".repeat(600);
  assert.equal(clampTitle(long).length, 512);
});

test("isExcludedDomain matches domain and subdomains", () => {
  const excluded = ["example.com", "news.site.org"];
  assert.equal(isExcludedDomain("example.com", excluded), true);
  assert.equal(isExcludedDomain("sub.example.com", excluded), true);
  assert.equal(isExcludedDomain("notexample.com", excluded), false);
  assert.equal(isExcludedDomain("example.com.evil.com", excluded), false);
});

test("splitSecondsByDateHour splits on the hour boundary", () => {
  const start = new Date(2026, 0, 15, 10, 30, 0).getTime();
  const end = new Date(2026, 0, 15, 11, 15, 0).getTime();
  const chunks = splitSecondsByDateHour(start, end);

  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].date, "2026-01-15");
  assert.equal(chunks[0].hour, 10);
  assert.equal(chunks[0].seconds, 1800);
  assert.equal(chunks[1].hour, 11);
  assert.equal(chunks[1].seconds, 900);
});

test("splitSecondsByDateHour splits across midnight", () => {
  const start = new Date(2026, 0, 15, 23, 50, 0).getTime();
  const end = new Date(2026, 0, 16, 0, 10, 0).getTime();
  const chunks = splitSecondsByDateHour(start, end);

  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].date, "2026-01-15");
  assert.equal(chunks[0].hour, 23);
  assert.equal(chunks[0].seconds, 600);
  assert.equal(chunks[1].date, "2026-01-16");
  assert.equal(chunks[1].hour, 0);
  assert.equal(chunks[1].seconds, 600);
});

test("localDateKey uses local calendar dates", () => {
  assert.equal(localDateKey(new Date(2026, 10, 30, 23, 59, 0).getTime()), "2026-11-30");
});
