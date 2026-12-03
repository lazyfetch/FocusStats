const IGNORED_PROTOCOLS = new Set([
  "chrome:",
  "chrome-extension:",
  "chrome-untrusted:",
  "edge:",
  "about:",
  "devtools:",
  "view-source:",
  "brave:",
  "opera:",
  "vivaldi:"
]);

export function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}

export function localDateKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function localHour(ts) {
  return new Date(ts).getHours();
}

export function localWeekday(ts) {
  return new Date(ts).getDay();
}

export function isTrackableUrl(rawUrl) {
  if (!rawUrl) return false;
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (IGNORED_PROTOCOLS.has(url.protocol)) return false;
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  return Boolean(url.hostname);
}

export function normalizeUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    url.hash = "";
    return url.href;
  } catch {
    return rawUrl || "";
  }
}

export function domainFromUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host.startsWith("www.") ? host.slice(4) : host;
  } catch {
    return "";
  }
}

export function clampTitle(title, max = 512) {
  if (!title) return "";
  return title.length > max ? title.slice(0, max - 1) + "\u2026" : title;
}

export function isExcludedDomain(domain, excludedDomains) {
  if (!domain || !Array.isArray(excludedDomains) || excludedDomains.length === 0) {
    return false;
  }
  return excludedDomains.some((entry) => {
    const clean = String(entry).trim().toLowerCase();
    if (!clean) return false;
    return domain === clean || domain.endsWith("." + clean);
  });
}

export function splitSecondsByDateHour(startMs, endMs) {
  const out = [];
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return out;
  }
  let cur = startMs;
  let guard = 0;
  while (cur < endMs && guard < 2000) {
    guard += 1;
    const d = new Date(cur);
    const hour = d.getHours();
    const next = new Date(cur);
    next.setMinutes(0, 0, 0);
    next.setHours(hour + 1);
    let boundary = next.getTime();
    if (!Number.isFinite(boundary) || boundary <= cur) boundary = cur + 3600000;
    if (boundary > endMs) boundary = endMs;
    out.push({ date: localDateKey(cur), hour, seconds: (boundary - cur) / 1000 });
    cur = boundary;
  }
  return out;
}
