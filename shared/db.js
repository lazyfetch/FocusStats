export const DB_NAME = "focusstats";
export const DB_VERSION = 2;

const STORES = {
  visits: "visits",
  sessions: "sessions",
  daily: "daily",
  historyVisits: "historyVisits",
  historySessions: "historySessions",
  historyDaily: "historyDaily",
  meta: "meta"
};

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(STORES.visits)) {
        const store = db.createObjectStore(STORES.visits, { keyPath: "id" });
        store.createIndex("date", "date");
        store.createIndex("domain", "domain");
        store.createIndex("startedAt", "startedAt");
        store.createIndex("sessionId", "sessionId");
        store.createIndex("domain_startedAt", ["domain", "startedAt"]);
      }

      if (!db.objectStoreNames.contains(STORES.sessions)) {
        const store = db.createObjectStore(STORES.sessions, { keyPath: "id" });
        store.createIndex("startedAt", "startedAt");
        store.createIndex("date", "date");
      }

      if (!db.objectStoreNames.contains(STORES.daily)) {
        const store = db.createObjectStore(STORES.daily, { keyPath: "key" });
        store.createIndex("date", "date");
        store.createIndex("domain", "domain");
      }

      if (!db.objectStoreNames.contains(STORES.historyVisits)) {
        const store = db.createObjectStore(STORES.historyVisits, {
          keyPath: "id"
        });
        store.createIndex("date", "date");
        store.createIndex("domain", "domain");
        store.createIndex("startedAt", "startedAt");
        store.createIndex("domain_startedAt", ["domain", "startedAt"]);
      }

      if (!db.objectStoreNames.contains(STORES.historySessions)) {
        const store = db.createObjectStore(STORES.historySessions, {
          keyPath: "id"
        });
        store.createIndex("startedAt", "startedAt");
        store.createIndex("date", "date");
      }

      if (!db.objectStoreNames.contains(STORES.historyDaily)) {
        const store = db.createObjectStore(STORES.historyDaily, {
          keyPath: "key"
        });
        store.createIndex("date", "date");
        store.createIndex("domain", "domain");
      }

      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta, { keyPath: "key" });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("IndexedDB upgrade blocked"));
  });
  return dbPromise;
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function withStore(name, mode, fn) {
  const db = await openDB();
  const tx = db.transaction(name, mode);
  const done = txDone(tx);
  const store = tx.objectStore(name);
  const result = await fn(store);
  await done;
  return result;
}

export async function getMeta(key) {
  const row = await withStore(STORES.meta, "readonly", (store) =>
    requestToPromise(store.get(key))
  );
  return row ? row.value : undefined;
}

export async function setMeta(key, value) {
  await withStore(STORES.meta, "readwrite", (store) =>
    requestToPromise(store.put({ key, value }))
  );
}

export async function getSettings() {
  return (await getMeta("settings")) || {};
}

export async function saveSettings(settings) {
  await setMeta("settings", settings);
}

export async function getTrackerState() {
  return getMeta("trackerState");
}

export async function saveTrackerState(state) {
  await setMeta("trackerState", state);
}

export async function putVisit(visit) {
  await withStore(STORES.visits, "readwrite", (store) =>
    requestToPromise(store.put(visit))
  );
}

export async function putSession(session) {
  await withStore(STORES.sessions, "readwrite", (store) =>
    requestToPromise(store.put(session))
  );
}

export async function getDaily(key) {
  return withStore(STORES.daily, "readonly", (store) =>
    requestToPromise(store.get(key))
  );
}

export async function putDaily(record) {
  await withStore(STORES.daily, "readwrite", (store) =>
    requestToPromise(store.put(record))
  );
}

export async function getDailyRange(startDate, endDate) {
  return withStore(STORES.daily, "readonly", (store) =>
    requestToPromise(
      store.index("date").getAll(IDBKeyRange.bound(startDate, endDate))
    )
  );
}

export async function getAllDaily() {
  return withStore(STORES.daily, "readonly", (store) =>
    requestToPromise(store.getAll())
  );
}

export async function getLiveDataSummary() {
  const [visits, sessions, daily] = await Promise.all([
    withStore(STORES.visits, "readonly", (store) =>
      requestToPromise(store.count())
    ),
    withStore(STORES.sessions, "readonly", (store) =>
      requestToPromise(store.count())
    ),
    getAllDaily()
  ]);
  const dates = [
    ...new Set(daily.map((row) => row.date).filter(Boolean))
  ].sort();
  let seconds = 0;
  for (const row of daily) seconds += Number(row.seconds) || 0;
  return {
    visits,
    sessions,
    days: dates.length,
    dailyRows: daily.length,
    seconds,
    firstDate: dates[0] || null,
    lastDate: dates[dates.length - 1] || null
  };
}

export async function getDailyByDomain(domain) {
  return withStore(STORES.daily, "readonly", (store) =>
    requestToPromise(store.index("domain").getAll(domain))
  );
}

export async function getHistoryDailyRange(startDate, endDate) {
  return withStore(STORES.historyDaily, "readonly", (store) =>
    requestToPromise(
      store.index("date").getAll(IDBKeyRange.bound(startDate, endDate))
    )
  );
}

export async function getHistoryDailyByDomain(domain) {
  return withStore(STORES.historyDaily, "readonly", (store) =>
    requestToPromise(store.index("domain").getAll(domain))
  );
}

export async function getAllHistoryDaily() {
  return withStore(STORES.historyDaily, "readonly", (store) =>
    requestToPromise(store.getAll())
  );
}

export async function putHistoryDaily(record) {
  await withStore(STORES.historyDaily, "readwrite", (store) =>
    requestToPromise(store.put(record))
  );
}

export async function getSessionsRange(startMs, endMs) {
  return withStore(STORES.sessions, "readonly", async (store) => {
    const rows = await requestToPromise(
      store.index("startedAt").getAll(IDBKeyRange.upperBound(endMs))
    );
    return rows.filter((row) => (row.endedAt ?? row.startedAt) >= startMs);
  });
}

export async function getAllSessions() {
  return withStore(STORES.sessions, "readonly", (store) =>
    requestToPromise(store.getAll())
  );
}

export async function getHistorySessionsRange(startMs, endMs) {
  return withStore(STORES.historySessions, "readonly", async (store) => {
    const rows = await requestToPromise(
      store.index("startedAt").getAll(IDBKeyRange.upperBound(endMs))
    );
    return rows.filter((row) => (row.endedAt ?? row.startedAt) >= startMs);
  });
}

export async function getAllHistorySessions() {
  return withStore(STORES.historySessions, "readonly", (store) =>
    requestToPromise(store.getAll())
  );
}

export async function putHistorySession(session) {
  await withStore(STORES.historySessions, "readwrite", (store) =>
    requestToPromise(store.put(session))
  );
}

export async function getVisitsRange(startMs, endMs) {
  return withStore(STORES.visits, "readonly", (store) =>
    requestToPromise(
      store.index("startedAt").getAll(IDBKeyRange.bound(startMs, endMs))
    )
  );
}

export async function getAllVisits() {
  return withStore(STORES.visits, "readonly", (store) =>
    requestToPromise(store.getAll())
  );
}

export async function getVisitsBySession(sessionId) {
  return withStore(STORES.visits, "readonly", (store) =>
    requestToPromise(store.index("sessionId").getAll(sessionId))
  );
}

export async function getVisitsByDomainRange(domain, startMs, endMs) {
  return withStore(STORES.visits, "readonly", (store) =>
    requestToPromise(
      store
        .index("domain_startedAt")
        .getAll(IDBKeyRange.bound([domain, startMs], [domain, endMs]))
    )
  );
}

export async function getHistoryVisitsRange(startMs, endMs) {
  return withStore(STORES.historyVisits, "readonly", (store) =>
    requestToPromise(
      store.index("startedAt").getAll(IDBKeyRange.bound(startMs, endMs))
    )
  );
}

export async function getHistoryVisitsByDomainRange(domain, startMs, endMs) {
  return withStore(STORES.historyVisits, "readonly", (store) =>
    requestToPromise(
      store
        .index("domain_startedAt")
        .getAll(IDBKeyRange.bound([domain, startMs], [domain, endMs]))
    )
  );
}

export async function getAllHistoryVisits() {
  return withStore(STORES.historyVisits, "readonly", (store) =>
    requestToPromise(store.getAll())
  );
}

export async function putHistoryVisit(visit) {
  await withStore(STORES.historyVisits, "readwrite", (store) =>
    requestToPromise(store.put(visit))
  );
}

export async function clearHistoryData() {
  const db = await openDB();
  const names = [
    STORES.historyVisits,
    STORES.historySessions,
    STORES.historyDaily,
    STORES.meta
  ];
  const tx = db.transaction(names, "readwrite");
  const done = txDone(tx);
  tx.objectStore(STORES.historyVisits).clear();
  tx.objectStore(STORES.historySessions).clear();
  tx.objectStore(STORES.historyDaily).clear();
  tx.objectStore(STORES.meta).delete("historyImport");
  await done;
}

function deleteWhere(store, predicate) {
  return new Promise((resolve, reject) => {
    const req = store.openCursor();
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve();
      if (predicate(cursor.value)) cursor.delete();
      cursor.continue();
    };
  });
}

/**
 * Replace imported history. With `keepBefore` ({ ms, date }) only records at or
 * after that point are replaced, so older imported data (which Chrome may have
 * already expired) survives an incremental re-sync.
 */
export async function replaceHistoryData({
  visits = [],
  sessions = [],
  daily = [],
  stats = null,
  keepBefore = null
} = {}) {
  const db = await openDB();
  const names = [
    STORES.historyVisits,
    STORES.historySessions,
    STORES.historyDaily,
    STORES.meta
  ];
  const tx = db.transaction(names, "readwrite");
  const done = txDone(tx);

  const visitStore = tx.objectStore(STORES.historyVisits);
  const sessionStore = tx.objectStore(STORES.historySessions);
  const dailyStore = tx.objectStore(STORES.historyDaily);
  if (keepBefore) {
    await Promise.all([
      deleteWhere(visitStore, (v) => (v.startedAt ?? 0) >= keepBefore.ms),
      deleteWhere(sessionStore, (s) => (s.startedAt ?? 0) >= keepBefore.ms),
      deleteWhere(dailyStore, (r) => (r.date ?? "") >= keepBefore.date)
    ]);
  } else {
    visitStore.clear();
    sessionStore.clear();
    dailyStore.clear();
  }

  for (const visit of visits) visitStore.put(visit);
  for (const session of sessions) sessionStore.put(session);
  for (const row of daily) dailyStore.put(row);

  if (stats) {
    tx.objectStore(STORES.meta).put({ key: "historyImport", value: stats });
  }

  await done;
}

export async function clearAllData() {
  const db = await openDB();
  const names = Object.values(STORES);
  const tx = db.transaction(names, "readwrite");
  const done = txDone(tx);
  for (const name of names) {
    tx.objectStore(name).clear();
  }
  await done;
}

export async function replaceAllData(backup = {}) {
  const db = await openDB();
  const names = Object.values(STORES);
  const tx = db.transaction(names, "readwrite");
  const done = txDone(tx);

  for (const name of names) tx.objectStore(name).clear();

  const putAll = (name, rows) => {
    if (!Array.isArray(rows)) return;
    const store = tx.objectStore(name);
    for (const row of rows) {
      if (row && typeof row === "object") store.put(row);
    }
  };

  putAll(STORES.visits, backup.visits);
  putAll(STORES.sessions, backup.sessions);
  putAll(STORES.daily, backup.daily);
  putAll(STORES.historyVisits, backup.imported?.visits);
  putAll(STORES.historySessions, backup.imported?.sessions);
  putAll(STORES.historyDaily, backup.imported?.daily);

  if (Array.isArray(backup.meta)) {
    const store = tx.objectStore(STORES.meta);
    for (const row of backup.meta) {
      if (!row || row.key === "trackerState") continue;
      store.put({ key: row.key, value: row.value });
    }
  }

  await done;
}

export async function clearRawData() {
  const db = await openDB();
  const tx = db.transaction([STORES.visits, STORES.sessions], "readwrite");
  const done = txDone(tx);
  tx.objectStore(STORES.visits).clear();
  tx.objectStore(STORES.sessions).clear();
  await done;
}

export async function pruneRawData(beforeMs) {
  const db = await openDB();
  const tx = db.transaction([STORES.visits, STORES.sessions], "readwrite");
  const done = txDone(tx);

  const visitCursor = tx
    .objectStore(STORES.visits)
    .index("startedAt")
    .openCursor(IDBKeyRange.upperBound(beforeMs));
  visitCursor.onsuccess = (event) => {
    const cursor = event.target.result;
    if (cursor) {
      cursor.delete();
      cursor.continue();
    }
  };

  const sessionCursor = tx
    .objectStore(STORES.sessions)
    .index("startedAt")
    .openCursor(IDBKeyRange.upperBound(beforeMs));
  sessionCursor.onsuccess = (event) => {
    const cursor = event.target.result;
    if (cursor) {
      cursor.delete();
      cursor.continue();
    }
  };

  await done;
}

export async function exportAll() {
  const [
    visits,
    sessions,
    daily,
    historyVisits,
    historySessions,
    historyDaily,
    meta
  ] = await Promise.all([
    getAllVisits(),
    getAllSessions(),
    getAllDaily(),
    getAllHistoryVisits(),
    getAllHistorySessions(),
    getAllHistoryDaily(),
    withStore(STORES.meta, "readonly", (store) =>
      requestToPromise(store.getAll())
    )
  ]);

  return {
    app: "FocusStats",
    schemaVersion: DB_VERSION,
    exportedAt: new Date().toISOString(),
    visits,
    sessions,
    daily,
    imported: {
      visits: historyVisits,
      sessions: historySessions,
      daily: historyDaily
    },
    meta
  };
}
