import {
  escapeHtml,
  formatDateShort,
  formatDuration,
  formatWeekday
} from "../shared/format.js";

let accentRgbCache = "";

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

export function renderHeatmap(container, matrix, options = {}) {
  const {
    labels = [],
    valueFormatter = formatDuration,
    emptyText = "No data yet."
  } = options;

  if (!container) return;
  container.innerHTML = "";

  const rows = matrix || [];
  if (rows.length === 0) {
    container.innerHTML = `<div class="empty">${escapeHtml(emptyText)}</div>`;
    return;
  }

  const max = Math.max(0, ...rows.flat());
  const grid = document.createElement("div");
  grid.className = "heatmap-grid";

  const corner = document.createElement("div");
  corner.className = "heatmap-corner";
  grid.appendChild(corner);

  for (let hour = 0; hour < 24; hour += 1) {
    const cell = document.createElement("div");
    cell.className = "heatmap-hour";
    cell.textContent = hour % 3 === 0 ? String(hour).padStart(2, "0") : "";
    grid.appendChild(cell);
  }

  rows.forEach((row, dayIndex) => {
    const day = document.createElement("div");
    day.className = "heatmap-day";
    day.textContent = labels[dayIndex] || formatWeekday(dayIndex);
    grid.appendChild(day);

    for (let hour = 0; hour < 24; hour += 1) {
      const value = row[hour] || 0;
      const cell = document.createElement("div");
      cell.className = "heatmap-cell";
      cell.style.background = heatColor(max ? value / max : 0);
      const label = `${labels[dayIndex] || ""} ${String(hour).padStart(
        2,
        "0"
      )}:00`;
      cell.title = `${label} \u2014 ${valueFormatter(value)}`;
      cell.setAttribute("aria-label", cell.title);
      grid.appendChild(cell);
    }
  });

  container.appendChild(grid);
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
