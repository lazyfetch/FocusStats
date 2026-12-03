# FocusStats

A lightweight, **local-only** Chrome extension that tracks how you spend time
browsing and shows the data in a full-page dashboard. No accounts, no servers,
no analytics, no network requests.

## Features

- **Overview** — measured vs estimated time, top sites, and a daily trend.
- **Sites** — time, share, visits, time per visit, and last seen; sort by time
  or visits. Site detail includes a 30-day sparkline, hourly distribution, top
  pages, and recent visits.
- **Rhythm** — a 7 × 24 weekday-by-hour heatmap with peak window, weekend, and
  late-night facts.
- **Patterns** — a measured-only seven-day projection, focus blocks, pages per
  session, active days, and site momentum. Focus blocks use measured sessions
  only; imported history is excluded there.
- **Chrome history import** — reconstruct earlier browsing from Chrome history,
  with explicit estimated-time ranges, confidence dimensions, coverage and
  truncation reporting, and conservative duplicate handling. After a successful
  import, the dashboard switches to the matching 30/90/365-day range so the
  imported data is visible.
- **Date ranges** — today, yesterday, last 7/30/90/365 days, this week, all
  time, or a custom range.
- **Export / restore / clear** — full JSON backup (including imported history),
  restore from a JSON backup, live visits CSV, daily aggregates CSV, and
  separate clear actions.
- **Settings** — pause tracking, idle threshold, session gap, excluded domains,
  optional raw-data retention, history import window, and an include-history
  toggle.

## Automatic history sync and insights

- **Opt-in import.** On install the dashboard opens and offers to import Chrome history (up to a year). Nothing is read until the user clicks Import in a plain-language dialog. After that it re-syncs incrementally on browser start and hourly; older imported data is kept even after Chrome expires it.
- **No silent truncation.** History queries that return a full page are split in half until complete.
- **Gap bridging.** Visit timestamps are real, so timing insights (sleep window, habit loops, chains) work from day one. Durations are estimated; streaming, music and games get wider dwell caps. Insight cards are tagged "From visit timestamps" or "Uses estimated time".
- **Insights tab** (`shared/insights.js`): three plain-language stats (unbroken focus, site hopping, this week vs usual), a ranked feed of personal insights (work-hours leakage, how mornings start, compulsive checking, what cutting back would free up), a weekday-seasonal 7-day forecast with a backtest, k-means day types and outlier days.
- **Habits tab**: habit loops, time-of-day sites, A to B chains, navigation intent, session-length histogram, rabbit holes, site momentum.
- **Charts**: donut by category, line trend with moving average, weekly stacked mix, 24h radial clock, weekday averages, overnight offline window.

## Privacy

- All data is stored in the extension's local IndexedDB (`focusstats`).
- No network requests, no content scripts, no `webRequest`, no host permissions.
- Removing the extension deletes its local data.
- Incognito windows are not tracked unless you explicitly allow the extension in
  incognito (Chrome setting).
- Chrome history is read **only when you click Import history**. It is not read
  continuously, and it never leaves the machine.

Chrome will show a **"Read your browsing history"** warning because FocusStats
requests the `history` permission for manual backfill. The `tabs` permission is
also required to read the active tab's URL and title.

## Install (unpacked)

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (`projects/focusstats`).
4. Click the FocusStats toolbar icon to open the dashboard.

After loading, browse a few sites normally. Data appears after the first
checkpoint (about a minute) or when you switch tabs. To add earlier history, open
**Settings & data → Chrome history → Import history**.

## How tracking works

- One **active visit** is tracked at a time: the focused window's active tab,
  while Chrome is not idle. A focused tab that is **playing audio/video** keeps
  counting even if the system goes idle, so long videos are not cut short.
- Events used: tab activation, tab URL/title updates, window focus changes,
  idle/lock state, tab close, browser startup/install.
- A **session** is a continuous period of activity. A gap longer than the
  session gap (default 5 minutes) starts a new session.
- While a visit is active, a 1-minute alarm checkpoints progress to IndexedDB.
  The alarm is removed as soon as no visit is active.
- If the service worker is restarted or Chrome crashes, the last checkpoint is
  used to recover. Gaps caused by sleep/suspension are not counted.

## How history import works

Chrome history records navigation events, not time on page. FocusStats therefore
treats imported data as **estimated**, never as measured:

- **Three dwell scenarios** — conservative (≈1 min cap), moderate (≈5 min cap),
  and liberal (≈10 min cap). Charts use the moderate scenario; the import panel
  shows the full range. The terminal visit in a session has **unknown duration**
  and is excluded from conservative/moderate totals; the liberal scenario adds a
  documented 60-second assumption.
- **Navigation metadata, not dwell proof** — `transition`, `referringVisitId`,
  and `isLocal` are stored for confidence and future navigation-graph features.
  They are not used to assign time, because Chrome cannot tell which tab was
  actually active.
- **Synced visits** — visits with `isLocal === false` are excluded by default.
  If `isLocal` is unavailable, visits are included with locality marked
  unknown.
- **Confidence dimensions** — locality, transition quality, interval quality,
  session quality, and import coverage. Duration confidence and visit-count
  confidence are reported separately, and the underlying dimensions stay
  visible in the import panel.
- **Coverage and truncation** — the requested range is read in ≈31-day windows.
  The panel reports the requested window, the active date range and active-day
  count, completed search windows, and whether application caps were reached. A
  completed import is not described as complete coverage if a cap was hit.
- **Conservative deduplication** — imported visits keep Chrome's `visitId`;
  live visits keep their own ID. A history visit is removed from aggregates only
  when it uniquely matches one live visit by normalized URL and ≤60 seconds.
  Ambiguous matches are kept, tagged `possible`, and counted.
- **Separate aggregation** — merged rows retain `measuredSeconds` and
  `estimatedSeconds` (plus live/history visit counts). The dashboard shows the
  split rather than turning estimates into an apparently precise total.

## How the analysis works

- **Projection** — a least-squares trend plus weekday seasonality fitted to up
  to 28 complete **measured** days; the band is roughly an 80% interval from the
  residual spread and widens with the horizon. It is a local heuristic, not a
  promise, and imported estimates are not used as training data.
- **Site momentum** — per-domain time change against the previous equal-length
  period. When history is included, the caption says so.
- **Focus blocks** — measured sessions of 25 minutes or more only.
- **Feature layer** — `shared/features.js` builds rebuildable daily, domain,
  temporal, and session features with measured/estimated time kept identifiable.
  Future analytics should consume these features, not raw Chrome history.

## Permissions

| Permission         | Why                                                   |
| ------------------ | ----------------------------------------------------- |
| `tabs`             | Read the active tab's URL/title                       |
| `idle`             | Stop counting when the machine is idle or locked      |
| `alarms`           | 1-minute checkpoint while actively browsing           |
| `unlimitedStorage` | Keep IndexedDB data from being evicted                |
| `history`          | Manual Chrome-history backfill when you click Import  |

## Persistence and backups

Live tracking data lives in the extension's IndexedDB and is not cleared by
reloading the extension, updating its files, or restarting Chrome. Schema
upgrades are additive: existing stores are kept and only missing stores or
indexes are created. The Settings panel shows a measured-data summary and the
current extension ID so local data can be verified.

An unpacked extension without a fixed manifest key gets an ID derived from its
folder path. Moving or re-loading it from a different path creates a new
extension ID with a separate IndexedDB. Keep the extension folder path stable.
Before moving or reinstalling, use **Export JSON**; afterward use **Restore
JSON** to load the backup into the new installation.

## Data model

IndexedDB database `focusstats`, version 2:

- `visits` — `id, sessionId, tabId, windowId, url, domain, title, startedAt,
  endedAt, seconds, date, hour, weekday`.
- `sessions` — `id, startedAt, endedAt, seconds, domains, visitCount, date`.
- `daily` — key `date|domain`; `seconds, hours[24], visits, firstSeen,
  lastSeen` (pre-aggregated for fast dashboard loads).
- `historyVisits` / `historySessions` / `historyDaily` — raw imported facts and
  derived history aggregates, with source/estimated metadata.
- `meta` — settings, tracker state, and the last `historyImport` report.

URLs are normalized by removing `#fragments`. Internal pages (`chrome://`,
`chrome-extension://`, `devtools://`, `about:`, `view-source:`, new tab) are
ignored.

## Project layout

```
focusstats/
  manifest.json
  background/
    service-worker.js   # event wiring, persistence, recovery
    tracker-core.js     # pure visit/session state machine
    history-core.js     # pure history estimation/aggregation
    stats.js            # URL/date/hour helpers
    constants.js
  shared/
    db.js               # IndexedDB schema + queries
    merge.js            # live/history reconciliation and merging
    features.js         # rebuildable feature layer
    format.js           # formatting helpers
  dashboard/
    dashboard.html
    dashboard.css
    dashboard.js
    charts.js
    history-import.js   # Chrome history import pipeline
  icons/
  tests/
```

## Development

Requirements: Node.js 20+ (for tests only; the extension itself has no build
step and no dependencies).

```bash
npm test
```

The tests cover URL filtering, date/hour splitting across boundaries and
midnight, visit/session transitions, checkpoints, history estimation scenarios,
confidence, conservative deduplication, measured/estimated merging, and feature
builders.

## Limitations

- Time is attributed to the **focused** window's active tab. Unfocused windows
  are not counted.
- Background audio/video is not counted unless the tab is focused.
- A focused video that is muted or silent may be treated as idle after the idle
  threshold. Raise the idle threshold in Settings if you watch long silent
  content.
- If Chrome is force-quit between checkpoints, up to ~1 minute of the current
  visit may be lost (never over-counted).
- Historical data is stored in the local timezone at the time it was recorded.
- Imported history time is an estimate. It cannot distinguish multiple tabs,
  background reading, or the terminal visit's duration.
- Incognito tracking is off by default.
