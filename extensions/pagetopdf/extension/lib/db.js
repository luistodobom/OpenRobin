// Tiny IndexedDB wrapper storing captures (image tiles are Blobs).
import { IN_PRIVATE, SPLIT_INCOGNITO } from './platform.js';
const DB_NAME = 'pagetopdf';
const STORE = 'captures';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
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
    const store = t.objectStore(STORE);
    let result, failure;
    Promise.resolve(fn(store)).then(r => { result = r; }, e => { failure = e; try { t.abort(); } catch { /* already finished */ } });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(failure || t.error);
    t.onabort = () => reject(failure || t.error);
  }));
}

const req2p = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

const put = rec => tx('readwrite', s => req2p(s.put(rec)));
const get = id => tx('readonly', s => req2p(s.get(id)));
const del = id => tx('readwrite', s => req2p(s.delete(id)));
const update = (id, patch) => tx('readwrite', s => new Promise((resolve, reject) => {
  const get = s.get(id);
  get.onsuccess = () => {
    const rec = get.result;
    if (!rec) return reject(new Error('Capture not found'));
    Object.assign(rec, patch);
    s.put(rec);
    resolve(rec);
  };
  get.onerror = () => reject(get.error);
}));

const list = () => tx('readonly', s => new Promise((resolve, reject) => {
  const out = [];
  const req = s.index('createdAt').openCursor(null, 'prev');
  req.onsuccess = () => {
    const c = req.result;
    if (!c) return resolve(out);
    const { id, url, title, createdAt, width, height, thumb, scale, cssWidth, cssHeight, private: priv } = c.value;
    out.push({ id, url, title, createdAt, width, height, thumb, scale, cssWidth, cssHeight, private: !!priv });
    c.continue();
  };
  req.onerror = () => reject(req.error);
}));

// Firefox/Safari ("spanning" incognito): extension pages in private windows can't write to
// IndexedDB (Firefox refuses any mutation there), so they ask the background, which keeps the
// one database (captures from private windows are tagged and purged, see background.js).
// Blobs survive extension messaging, so records travel whole.
const OPS = { put, get, del, update, list };
const PROXY = IN_PRIVATE && !SPLIT_INCOGNITO && typeof document !== 'undefined';
const call = (op, ...args) => PROXY
  ? chrome.runtime.sendMessage({ type: 'db', op, args }).then(r => { if (r?.error) throw new Error(r.error); return r?.value; })
  : OPS[op](...args);

export const putCapture = rec => call('put', rec);
export const getCapture = id => call('get', id);
export const deleteCapture = id => call('del', id);
// Read-modify-write in one transaction, so concurrent updates (edits being saved while the
// thumbnail is redrawn) never overwrite each other's fields.
export const updateCapture = (id, patch) => call('update', id, patch);
// Lightweight listing without the big tile blobs.
export const listCaptures = () => call('list');

/** Background side of the proxy: answers {type: 'db'} messages. */
export function serveDb(msg, sendResponse) {
  if (!OPS[msg.op]) return false;
  OPS[msg.op](...msg.args).then(value => sendResponse({ value }), e => sendResponse({ error: String(e?.message || e) }));
  return true;
}
