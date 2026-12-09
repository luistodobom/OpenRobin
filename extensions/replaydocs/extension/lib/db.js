// The library: documents analysed before, kept in IndexedDB on this device only.
// A record holds the document's revision log (columnar typed arrays, see changelog.js) and a
// short summary for the list page. Re-analysing a document downloads only newer revisions.
const DB_NAME = 'replaydocs';
const STORE = 'docs';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const s = req.result.createObjectStore(STORE, { keyPath: 'key' });
        s.createIndex('openedAt', 'openedAt');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    let result;
    Promise.resolve(fn(t.objectStore(STORE))).then(r => { result = r; }, e => { try { t.abort(); } catch {} reject(e); });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
const req2p = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const docKey = info => `${info.kind}:${info.id}:${info.base.match(/\/u\/(\d+)\//)?.[1] || '0'}`;
export const saveDoc = rec => tx('readwrite', s => req2p(s.put(rec)));
export const getDoc = key => tx('readonly', s => req2p(s.get(key)));
export const deleteDoc = key => tx('readwrite', s => req2p(s.delete(key)));
export const clearDocs = () => tx('readwrite', s => req2p(s.clear()));

// Everything but the logs, newest first.
export const listDocs = () => tx('readonly', s => new Promise((resolve, reject) => {
  const out = [];
  const req = s.index('openedAt').openCursor(null, 'prev');
  req.onsuccess = () => {
    const c = req.result;
    if (!c) return resolve(out);
    const { log, ...meta } = c.value;
    out.push(meta);
    c.continue();
  };
  req.onerror = () => reject(req.error);
}));
