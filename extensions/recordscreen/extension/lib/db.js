// IndexedDB storage for recordings.
//   recordings  metadata + thumbnail (small; listed by the library)
//   media       { id, blob } — the video itself, kept apart so listing stays cheap
//   chunks      { rid, seq, blob } — MediaRecorder output written while recording, so a crash
//               or a closed browser loses at most a second (see recoverUnfinished)
import { IN_PRIVATE, SPLIT_INCOGNITO } from './platform.js';
const DB_NAME = 'recordscreen';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('recordings', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
        db.createObjectStore('media', { keyPath: 'id' });
        db.createObjectStore('chunks', { keyPath: ['rid', 'seq'] });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(stores, mode, fn, opts) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode, opts);
    let result, failure;
    Promise.resolve(fn(t)).then(r => { result = r; }, e => { failure = e; try { t.abort(); } catch { /* finished */ } });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(failure || t.error);
    t.onabort = () => reject(failure || t.error);
  }));
}
const req2p = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

const OPS = {
  put: (rec, blob) => tx(['recordings', 'media'], 'readwrite', t => {
    t.objectStore('recordings').put(rec);
    if (blob) t.objectStore('media').put({ id: rec.id, blob });
  }),
  get: id => tx(['recordings'], 'readonly', t => req2p(t.objectStore('recordings').get(id))),
  getBlob: id => tx(['media'], 'readonly', t => req2p(t.objectStore('media').get(id))).then(r => r?.blob || null),
  del: id => tx(['recordings', 'media', 'chunks'], 'readwrite', t => {
    t.objectStore('recordings').delete(id);
    t.objectStore('media').delete(id);
    t.objectStore('chunks').delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
  }),
  update: (id, patch) => tx(['recordings'], 'readwrite', t => new Promise((resolve, reject) => {
    const s = t.objectStore('recordings');
    const g = s.get(id);
    g.onsuccess = () => {
      if (!g.result) return reject(new Error('Recording not found'));
      const rec = Object.assign(g.result, patch);
      s.put(rec); resolve(rec);
    };
    g.onerror = () => reject(g.error);
  })),
  list: () => tx(['recordings'], 'readonly', t => new Promise((resolve, reject) => {
    const out = [];
    const req = t.objectStore('recordings').index('createdAt').openCursor(null, 'prev');
    req.onsuccess = () => { const c = req.result; if (!c) return resolve(out); out.push(c.value); c.continue(); };
    req.onerror = () => reject(req.error);
  })),
  // Chunks are stored as bytes (not Blobs, whose files may not be written yet if the browser
  // crashes) in "strict" transactions, which are flushed to disk when they complete.
  putChunk: async (rid, seq, blob) => {
    const data = await blob.arrayBuffer();
    return tx(['chunks'], 'readwrite', t => { t.objectStore('chunks').put({ rid, seq, data, type: blob.type }); }, { durability: 'strict' });
  },
  takeChunks: rid => tx(['chunks'], 'readwrite', t => new Promise((resolve, reject) => {
    const s = t.objectStore('chunks');
    const range = IDBKeyRange.bound([rid, 0], [rid, Infinity]);
    const r = s.getAll(range);
    r.onsuccess = () => { s.delete(range); resolve(r.result.map(c => c.blob || new Blob([c.data], { type: c.type }))); };
    r.onerror = () => reject(r.error);
  })),
  chunkOwners: () => tx(['chunks'], 'readonly', t => new Promise((resolve, reject) => {
    const ids = new Set();
    const req = t.objectStore('chunks').openKeyCursor();
    req.onsuccess = () => { const c = req.result; if (!c) return resolve([...ids]); ids.add(c.key[0]); c.continue(); };
    req.onerror = () => reject(req.error);
  })),
};

// Firefox/Safari ("spanning" incognito): extension pages in private windows can't write to
// IndexedDB, so they ask the background, which owns the one database. Blobs survive messaging.
const PROXY = IN_PRIVATE && !SPLIT_INCOGNITO && typeof document !== 'undefined';
const call = (op, ...args) => PROXY
  ? chrome.runtime.sendMessage({ type: 'db', op, args }).then(r => { if (r?.error) throw new Error(r.error); return r?.value; })
  : OPS[op](...args);

export const putRecording = (rec, blob) => call('put', rec, blob);
export const getRecording = id => call('get', id);
export const getMedia = id => call('getBlob', id);
export const deleteRecording = id => call('del', id);
export const updateRecording = (id, patch) => call('update', id, patch);
export const listRecordings = () => call('list');
export const putChunk = (rid, seq, blob) => call('putChunk', rid, seq, blob);
export const takeChunks = rid => call('takeChunks', rid);
export const chunkOwners = () => call('chunkOwners');

/** Background side of the proxy: answers {type: 'db'} messages. */
export function serveDb(msg, sendResponse) {
  if (!OPS[msg.op]) return false;
  OPS[msg.op](...msg.args).then(value => sendResponse({ value }), e => sendResponse({ error: String(e?.message || e) }));
  return true;
}
