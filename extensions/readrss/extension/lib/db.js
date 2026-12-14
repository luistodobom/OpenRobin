// IndexedDB storage for feeds and posts. Only the background script opens it; pages go
// through messages (see pages/api.js). That keeps one writer, and works around Firefox
// refusing IndexedDB writes from extension pages in private windows.
//
//   feeds: { id, url, title, customTitle, siteUrl, icon, folder, order, notify (null|true|false),
//            etag, lastModified, lastChecked, lastNew, error, needsAccess, added }
//   items: { id: feedId|guid, feedId, guid, title, link, author, date, added, content, summary,
//            image, enclosures, read 0|1, starred 0|1, hidden 0|1, highlight 0|1, note, dupKey }
const NAME = 'readrss';
const VERSION = 1;
let dbp;

export function openDB() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('feeds')) {
        const f = db.createObjectStore('feeds', { keyPath: 'id' });
        f.createIndex('url', 'url', { unique: false });
      }
      if (!db.objectStoreNames.contains('items')) {
        const s = db.createObjectStore('items', { keyPath: 'id' });
        s.createIndex('feedId', 'feedId');
        s.createIndex('date', 'date');
        s.createIndex('unread', ['read', 'hidden']);
        s.createIndex('feedUnread', ['feedId', 'read', 'hidden']);
        s.createIndex('starred', 'starred');
        s.createIndex('dupKey', 'dupKey');
      }
    };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); dbp = null; }; resolve(db); };
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}

const done = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('aborted')); });
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function tx(stores, mode, fn) {
  const db = await openDB();
  const t = db.transaction(stores, mode);
  const finished = done(t); // attach before any await so the complete event can't be missed
  const result = await fn(...(Array.isArray(stores) ? stores : [stores]).map(s => t.objectStore(s)), t);
  await finished;
  return result;
}

export const getAll = (store, index, query) => tx(store, 'readonly', s => reqP((index ? s.index(index) : s).getAll(query)));
export const get = (store, key) => tx(store, 'readonly', s => reqP(s.get(key)));
export const put = (store, value) => tx(store, 'readwrite', s => reqP(s.put(value)));
export const del = (store, key) => tx(store, 'readwrite', s => reqP(s.delete(key)));
export const count = (store, index, query) => tx(store, 'readonly', s => reqP((index ? s.index(index) : s).count(query)));

// Iterate with a cursor; fn(value, cursor) may call cursor.update/delete in readwrite mode.
export function each(store, mode, index, query, fn, direction = 'next') {
  return tx(store, mode, s => new Promise((res, rej) => {
    const r = (index ? s.index(index) : s).openCursor(query, direction);
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return res();
      if (fn(c.value, c) === false) return res();
      c.continue();
    };
    r.onerror = () => rej(r.error);
  }));
}

export async function clearAll() {
  await tx(['feeds', 'items'], 'readwrite', (f, i) => { f.clear(); i.clear(); });
}
