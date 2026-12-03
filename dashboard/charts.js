import {
  escapeHtml,
  formatDateShort,
  formatDuration,
  formatWeekday
} from "../shared/format.js";

let accentRgbCache = "";

export function resetChartTheme() {
  accentRgbCache = "";
}

function accentRgb() {
  if (!accentRgbCache) {
    const value = getComputedStyle(document.documentElement)
      .getPropertyValue("--accent-rgb")
      .trim();
    accentRgbCache = value || "163, 59, 43";
  }
  return accentRgbCache;
}

export function heatColor(ratio) {
  const r = Math.max(0, Math.min(1, ratio || 0));
  const alpha = r <= 0 ? 0.05 : 0.14 + 0.76 * Math.pow(r, 0.55);
  return `rgba(${accentRgb()}, ${alpha.toFixed(3)})`;
}

export function renderBars(container, items, options = {}) {
  const {
    maxItems = 10,
    onSelect = null,
    valueFormatter = formatDuration,
    emptyText = "No data yet."
  } = options;

  if (!container) return;
  container.innerHTML = "";

  const list = (items || []).slice(0, maxItems);
  if (list.length === 0) {
    container.innerHTML = `<div class="empty">${escapeHtml(emptyText)}</div>`;
    return;
  }

  const max = Math.max(...list.map((item) => item.value || 0), 1);

  for (const item of list) {
    const row = document.createElement("div");
    row.className = "bar-row";
    if (item.domain) row.dataset.domain = item.domain;

    const label = document.createElement("div");
    label.className = "bar-label";
    label.textContent = item.label;
    label.title = item.label;

    const track = document.createElement("div");
    track.className = "bar-track";

    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.width = item.value
      ? `${Math.max(2, ((item.value || 0) / max) * 100)}%`
      : "0";

    const measured = Number(item.measuredSeconds) || 0;
    const estimated = Number(item.estimatedSeconds) || 0;
    if (measured > 0 && estimated > 0) {
      fill.classList.add("split");
      const measuredPart = document.createElement("span");
      measuredPart.className = "bar-seg measured";
      measuredPart.style.width = `${(measured / (measured + estimated)) * 100}%`;
      const estimatedPart = document.createElement("span");
      estimatedPart.className = "bar-seg estimated";
      estimatedPart.style.width = `${(estimated / (measured + estimated)) * 100}%`;
      fill.append(measuredPart, estimatedPart);
    } else if (estimated > 0) {
      fill.classList.add("estimated-only");
    }

    track.appendChild(fill);

    const value = document.createElement("div");
    value.className = "bar-value";
    value.textContent = `${
      estimated > 0 ? "~" : ""
    }${valueFormatter(item.value || 0)}`;

    row.append(label, track, value);

    if (onSelect) {
      row.style.cursor = "pointer";
      row.addEventListener("click", () => onSelect(item));
    }

    container.appendChild(row);
  }
}

export function renderColumns(container, items, options = {}) {
  const {
    valueFormatter = formatDuration,
    emptyText = "No data yet.",
    maxLabels = 12,
    height = null
  } = options;

  if (!container) return;
  container.innerHTML = "";

  const list = items || [];
  if (list.length === 0) {
    container.innerHTML = `<div class="empty">${escapeHtml(emptyText)}</div>`;
    return;
  }

  const max = Math.max(...list.map((item) => item.value || 0), 1);
  const wrap = document.createElement("div");
  wrap.className = "columns";
  if (height) wrap.style.height = `${height}px`;

  const step = Math.max(1, Math.ceil(list.length / maxLabels));

  list.forEach((item, index) => {
    const col = document.createElement("div");
    col.className = "column";
    col.title =
      item.title || `${item.label}: ${valueFormatter(item.value || 0)}`;

    const barWrap = document.createElement("div");
    barWrap.className = "column-bar-wrap";

    const bar = document.createElement("div");
    bar.className = "column-bar";
    bar.style.height = item.value
      ? `${Math.max(1, ((item.value || 0) / max) * 100)}%`
      : "0";
    barWrap.appendChild(bar);

    const label = document.createElement("div");
    label.className = "column-label";
    label.textContent = index % step === 0 ? item.label : "";

    col.append(barWrap, label);
    wrap.appendChild(col);
  });

  container.appendChild(wrap);
}

const CAL_DAYS = ["Mon", "", "Wed", "", "Fri", "", ""];

export function formatHours(seconds) {
  const h = (seconds || 0) / 3600;
  if (h <= 0) return "0 h";
  return `${h < 10 ? h.toFixed(1) : Math.round(h)} h`;
}

/** Calendar grid, one tile per day. series: [{date: 'YYYY-MM-DD', seconds}] */
export function renderCalendar(container, series) {
  if (!container) return;
  if (!series || !series.length) return empty(container, "No days in this range.");

  const max = Math.max(...series.map((p) => p.seconds), 1);
  const first = new Date(`${series[0].date}T12:00:00`);
  const pad = (first.getDay() + 6) % 7; // Monday first
  const weeks = Math.ceil((pad + series.length) / 7);
  const showNumbers = series.length <= 14;

  const months = new Array(weeks).fill("");
  const tiles = series.map((p, i) => {
    const d = new Date(`${p.date}T12:00:00`);
    const col = Math.floor((pad + i) / 7);
    if (d.getDate() === 1 || i === 0) {
      months[col] = d.toLocaleString(undefined, { month: "short" });
    }
    const label = `${d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short" })} — ${
      p.seconds > 0 ? formatHours(p.seconds) : "no browsing"
    }`;
    const bg = p.seconds > 0 ? heatColor(p.seconds / max) : "";
    return `<div class="cal-cell${p.seconds > 0 ? "" : " zero"}" style="${bg ? `background:${bg}` : ""}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${
      showNumbers && p.seconds > 0 ? `<span>${formatHours(p.seconds).replace(" h", "")}</span>` : ""
    }</div>`;
  });

  // Row-major so weekday labels live in the same grid as the tiles.
  const rows = [`<span class="cal-corner"></span>${months.map((m) => `<span class="cal-month">${escapeHtml(m)}</span>`).join("")}`];
  for (let r = 0; r < 7; r += 1) {
    rows.push(`<span class="cal-day">${CAL_DAYS[r]}</span>`);
    for (let col = 0; col < weeks; col += 1) {
      const idx = col * 7 + r - pad;
      rows.push(idx >= 0 && idx < tiles.length ? tiles[idx] : '<div class="cal-cell blank"></div>');
    }
  }

  container.innerHTML = `<div class="cal" style="--weeks:${weeks}">${rows.join("")}</div>
    <div class="heatmap-legend"><span>0 h</span><div class="heatmap-legend-scale">${[0.1, 0.3, 0.55, 0.8, 1]
      .map((r) => `<span class="heatmap-legend-swatch" style="background:${heatColor(r)}"></span>`)
      .join("")}</div><span>${formatHours(max)}</span></div>`;
}

export function renderForecast(container, history, forecast) {
  if (!container) return;
  container.innerHTML = "";

  const hist = (history || []).map((point) => ({
    date: point.date,
    value: Number(point.seconds ?? point.value ?? 0)
  }));
  const fut = forecast?.points || [];

  if (hist.length < 2) {
    container.innerHTML =
      '<div class="empty">Not enough history for a projection yet.</div>';
    return;
  }

  const width = 760;
  const height = 260;
  const padL = 48;
  const padR = 18;
  const padT = 16;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const total = hist.length + fut.length;
  const xAt = (index) =>
    padL + (total <= 1 ? 0 : (index / (total - 1)) * plotW);
  const maxY = Math.max(
    1,
    ...hist.map((point) => point.value),
    ...fut.map((point) => point.high ?? point.value)
  );
  const yAt = (value) => padT + plotH - (value / maxY) * plotH;

  const parts = [];

  for (let i = 0; i <= 4; i += 1) {
    const value = (maxY / 4) * i;
    const y = yAt(value);
    parts.push(
      `<line class="forecast-grid" x1="${padL}" y1="${y.toFixed(
        1
      )}" x2="${padL + plotW}" y2="${y.toFixed(1)}" />`
    );
    parts.push(
      `<text class="forecast-axis-text" x="${padL - 8}" y="${(
        y + 3
      ).toFixed(1)}" text-anchor="end">${formatDuration(value)}</text>`
    );
  }

  const histPoints = hist.map((point, index) => ({ ...point, index }));
  const obsPath = histPoints
    .map(
      (point, i) =>
        `${i === 0 ? "M" : "L"}${xAt(point.index).toFixed(1)},${yAt(
          point.value
        ).toFixed(1)}`
    )
    .join(" ");
  parts.push(`<path class="forecast-observed" d="${obsPath}" />`);

  if (fut.length) {
    const startIndex = hist.length - 1;
    const fPoints = fut.map((point, index) => ({
      ...point,
      index: startIndex + index + 1
    }));
    const lastHist = histPoints[histPoints.length - 1];

    const bandPoints = [
      ...fPoints.map(
        (point) =>
          `${xAt(point.index).toFixed(1)},${yAt(point.high).toFixed(1)}`
      ),
      ...[...fPoints]
        .reverse()
        .map(
          (point) =>
            `${xAt(point.index).toFixed(1)},${yAt(point.low).toFixed(1)}`
        )
    ].join(" ");

    parts.push(`<polygon class="forecast-band" points="${bandPoints}" />`);

    const projPath =
      `M${xAt(lastHist.index).toFixed(1)},${yAt(lastHist.value).toFixed(1)} ` +
      fPoints
        .map(
          (point) =>
            `L${xAt(point.index).toFixed(1)},${yAt(point.value).toFixed(1)}`
        )
        .join(" ");
    parts.push(`<path class="forecast-projected" d="${projPath}" />`);
    parts.push(
      `<line class="forecast-divider" x1="${xAt(startIndex).toFixed(
        1
      )}" y1="${padT}" x2="${xAt(startIndex).toFixed(1)}" y2="${
        padT + plotH
      }" />`
    );
  }

  const tickIndexes = new Set([0, hist.length - 1, total - 1]);
  for (const index of tickIndexes) {
    if (index < 0) continue;
    const date =
      index < hist.length ? hist[index].date : fut[index - hist.length]?.date;
    if (!date) continue;
    const anchor =
      index === 0 ? "start" : index === total - 1 ? "end" : "middle";
    parts.push(
      `<text class="forecast-axis-text" x="${xAt(index).toFixed(
        1
      )}" y="${height - 10}" text-anchor="${anchor}">${formatDateShort(
        date
      )}</text>`
    );
  }

  const legend = fut.length
    ? '<div class="forecast-legend"><span><span class="swatch observed"></span>Observed</span><span><span class="swatch projected"></span>Projected</span><span><span class="swatch band"></span>Likely range</span></div>'
    : "";

  container.innerHTML = `<svg class="forecast-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Observed and projected daily browsing time">${parts.join(
    ""
  )}</svg>${legend}`;
}

export function renderSparkline(container, values, options = {}) {
  const { width = 640, height = 64 } = options;

  if (!container) return;
  container.innerHTML = "";

  const list = (values && values.length ? values : [0]).map(
    (value) => Number(value) || 0
  );
  const max = Math.max(...list, 1);
  const pad = 4;
  const stepX = list.length > 1 ? (width - pad * 2) / (list.length - 1) : 0;

  const points = list.map((value, index) => {
    const x = pad + index * stepX;
    const y =
      height - pad - (value / max) * (height - pad * 2);
    return [x, y];
  });

  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("class", "sparkline");

  const line = points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${point[0].toFixed(1)},${point[1].toFixed(
          1
        )}`
    )
    .join(" ");

  const area = document.createElementNS(ns, "path");
  area.setAttribute(
    "d",
    `${line} L${points[points.length - 1][0].toFixed(1)},${height - pad} L${
      points[0][0].toFixed(1)
    },${height - pad} Z`
  );
  area.setAttribute("class", "sparkline-area");

  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", line);
  path.setAttribute("class", "sparkline-line");

  svg.append(area, path);
  container.appendChild(svg);
}

// ---------------------------------------------------------------------------
// Additional chart types (all inline SVG, theme-aware via CSS variables)
// ---------------------------------------------------------------------------

const SVG_NS = "http://www.w3.org/2000/svg";

function empty(container, text) {
  container.innerHTML = `<div class="empty">${escapeHtml(text)}</div>`;
}

function polar(cx, cy, r, angle) {
  return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
}

/** Donut chart. items: [{label, value, color}] */
export function renderDonut(container, items, options = {}) {
  const { centerLabel = "", centerValue = "", valueFormatter = formatDuration } = options;
  if (!container) return;
  const list = (items || []).filter((i) => i.value > 0);
  const total = list.reduce((t, i) => t + i.value, 0);
  if (!total) return empty(container, "No data in this range yet.");

  const size = 200;
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = 90;
  const rInner = 58;
  let angle = -Math.PI / 2;
  const arcs = list.map((item) => {
    const sweep = (item.value / total) * Math.PI * 2;
    const a0 = angle;
    const a1 = angle + Math.min(sweep, Math.PI * 2 - 0.0001);
    angle += sweep;
    const [x0, y0] = polar(cx, cy, rOuter, a0);
    const [x1, y1] = polar(cx, cy, rOuter, a1);
    const [x2, y2] = polar(cx, cy, rInner, a1);
    const [x3, y3] = polar(cx, cy, rInner, a0);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M${x0.toFixed(2)},${y0.toFixed(2)} A${rOuter},${rOuter} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)} L${x2.toFixed(2)},${y2.toFixed(2)} A${rInner},${rInner} 0 ${large} 0 ${x3.toFixed(2)},${y3.toFixed(2)} Z`;
    return `<path d="${d}" fill="${item.color}" stroke="var(--paper)" stroke-width="2"><title>${escapeHtml(item.label)} — ${valueFormatter(item.value)} (${Math.round((item.value / total) * 100)}%)</title></path>`;
  });

  const legend = list
    .slice(0, 8)
    .map(
      (i) =>
        `<li><span class="swatch-dot" style="background:${i.color}"></span><span class="legend-name">${escapeHtml(i.label)}</span><span class="legend-val">${Math.round((i.value / total) * 100)}%</span></li>`
    )
    .join("");

  container.innerHTML = `<div class="donut-wrap">
    <svg class="donut-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Share of time by category">${arcs.join("")}
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" class="donut-center-value">${escapeHtml(centerValue)}</text>
      <text x="${cx}" y="${cy + 16}" text-anchor="middle" class="donut-center-label">${escapeHtml(centerLabel)}</text>
    </svg>
    <ul class="donut-legend">${legend}</ul></div>`;
}

/** Line chart with optional smoothing line. points: [{date, value}] */
export function renderLineChart(container, points, options = {}) {
  const { smooth = 7, valueFormatter = formatDuration, ariaLabel = "Daily browsing time" } = options;
  if (!container) return;
  if (!points || points.length < 2) return empty(container, "Not enough days yet.");

  const width = 760;
  const height = 240;
  const padL = 48;
  const padR = 14;
  const padT = 14;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxY = Math.max(1, ...points.map((p) => p.value));
  const xAt = (i) => padL + (i / (points.length - 1)) * plotW;
  const yAt = (v) => padT + plotH - (v / maxY) * plotH;

  const avg = points.map((_, i) => {
    const from = Math.max(0, i - smooth + 1);
    const slice = points.slice(from, i + 1);
    return slice.reduce((t, p) => t + p.value, 0) / slice.length;
  });

  const path = (vals) =>
    vals.map((v, i) => `${i ? "L" : "M"}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(" ");

  const grid = [];
  for (let i = 0; i <= 4; i += 1) {
    const v = (maxY / 4) * i;
    const y = yAt(v);
    grid.push(
      `<line class="forecast-grid" x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}"/>`,
      `<text class="forecast-axis-text" x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end">${formatDuration(v)}</text>`
    );
  }
  const ticks = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);
  const labels = [...ticks]
    .map((i) => {
      const anchor = i === 0 ? "start" : i === points.length - 1 ? "end" : "middle";
      return `<text class="forecast-axis-text" x="${xAt(i).toFixed(1)}" y="${height - 8}" text-anchor="${anchor}">${formatDateShort(points[i].date)}</text>`;
    })
    .join("");

  const area = `${path(points.map((p) => p.value))} L${xAt(points.length - 1).toFixed(1)},${padT + plotH} L${padL},${padT + plotH} Z`;
  const dots = points
    .map(
      (p, i) =>
        `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(p.value).toFixed(1)}" r="${points.length > 45 ? 0 : 2.5}" class="line-dot"><title>${formatDateShort(p.date)} — ${valueFormatter(p.value)}</title></circle>`
    )
    .join("");
  const hit = points.length > 45
    ? points.map((p, i) => `<rect x="${(xAt(i) - plotW / points.length / 2).toFixed(1)}" y="${padT}" width="${(plotW / points.length).toFixed(1)}" height="${plotH}" fill="transparent"><title>${formatDateShort(p.date)} — ${valueFormatter(p.value)}</title></rect>`).join("")
    : "";

  container.innerHTML = `<svg class="forecast-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(ariaLabel)}">
    ${grid.join("")}<path class="line-area" d="${area}"/>
    <path class="line-raw" d="${path(points.map((p) => p.value))}"/>
    <path class="line-avg" d="${path(avg)}"/>${dots}${hit}${labels}</svg>
    <div class="forecast-legend"><span><span class="swatch observed"></span>Daily</span><span><span class="swatch projected"></span>${smooth}-day average</span></div>`;
}

/** Bed/wake times per night. nights:[{night, bedMin (since 18:00), wakeMin}] */
export function renderSleepChart(container, nights) {
  if (!container) return;
  const list = (nights || []).slice(-30);
  if (list.length < 4) return empty(container, "Needs a few nights of history.");

  const width = 760;
  const height = 220;
  const padL = 52;
  const padR = 14;
  const padT = 14;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  // y axis: minutes from 18:00 to 14:00 next day (20h)
  const span = 20 * 60;
  const yAt = (m) => padT + (Math.max(0, Math.min(span, m)) / span) * plotH;
  const barW = Math.min(18, (plotW / list.length) * 0.65);
  const xAt = (i) => padL + ((i + 0.5) / list.length) * plotW;

  const grid = [18, 21, 0, 3, 6, 9, 12]
    .map((h) => {
      const m = ((h - 18 + 24) % 24) * 60;
      const y = yAt(m);
      return `<line class="forecast-grid" x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}"/><text class="forecast-axis-text" x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end">${hourLabel12(h)}</text>`;
    })
    .join("");
  const bars = list
    .map((n, i) => {
      const y0 = yAt(n.bedMin);
      const wakeFromBed = ((n.wakeMin - 18 * 60 + 1440) % 1440);
      const y1 = yAt(wakeFromBed);
      return `<rect x="${(xAt(i) - barW / 2).toFixed(1)}" y="${y0.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, y1 - y0).toFixed(1)}" rx="3" class="sleep-bar"><title>${n.night} — ${(n.hours).toFixed(1)}h offline</title></rect>`;
    })
    .join("");
  const ticks = [0, Math.floor((list.length - 1) / 2), list.length - 1]
    .map((i) => `<text class="forecast-axis-text" x="${xAt(i).toFixed(1)}" y="${height - 8}" text-anchor="middle">${formatDateShort(list[i].night)}</text>`)
    .join("");
  container.innerHTML = `<svg class="forecast-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Estimated overnight offline window per night">${grid}${bars}${ticks}</svg>`;
}

function hourLabel12(h) {
  const suffix = h >= 12 ? "pm" : "am";
  return `${h % 12 === 0 ? 12 : h % 12}${suffix}`;
}

/** Ring showing a 0-1 fraction with a big centre value and a plain sentence. */
export function renderRing(container, fraction, { center = "", label = "", text = "" } = {}) {
  if (!container) return;
  const r = 48;
  const circ = 2 * Math.PI * r;
  const has = Number.isFinite(fraction);
  const f = has ? Math.max(0, Math.min(1, fraction)) : 0;
  container.innerHTML = `<svg viewBox="0 0 120 120" class="ring-svg" role="img" aria-label="${escapeHtml(label)}: ${escapeHtml(center)}">
    <circle cx="60" cy="60" r="${r}" class="ring-track"/>
    <circle cx="60" cy="60" r="${r}" class="ring-fill" stroke-dasharray="${(circ * f).toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 60 60)"/>
    <text x="60" y="68" text-anchor="middle" class="ring-value">${escapeHtml(has ? center : "\u2014")}</text></svg>
    <div class="ring-label">${escapeHtml(label)}</div><div class="ring-sub">${escapeHtml(text)}</div>`;
}
