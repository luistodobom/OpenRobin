// The reader's model: following feeds, fetching and merging posts, read/star state, folders.
// Runs in the background (service worker / event page); pages reach it through pages/api.js.
import * as db from './db.js';
import { parseFeed, NotAFeedError } from './feed.js';
import { feedLinksFromHTML, knownFeeds } from './discover.js';
import { getSettings } from './settings.js';
import { getRules, matchRules, applyActions } from './rules.js';
import { originPattern } from './access.js';

export class NeedsAccessError extends Error {
  constructor(origins) { super('ReadRSS needs permission to read this site.'); this.name = 'NeedsAccessError'; this.origins = origins; }
}
export class CandidatesError extends Error {
  constructor(candidates) { super('This page offers several feeds.'); this.name = 'CandidatesError'; this.candidates = candidates; }
}

export { originPattern };
export async function hasAccess(url) {
  try {
    return await chrome.permissions.contains({ origins: [originPattern(url)] });
  } catch { return true; } // browsers without optional host permissions (Safari) decide on fetch
}

const ACCEPT = 'application/rss+xml, application/atom+xml, application/feed+json, application/rdf+xml;q=0.9, application/xml;q=0.9, text/xml;q=0.9, application/json;q=0.8, */*;q=0.5';

function decode(buf, contentType) {
  let cs = contentType.match(/charset=["']?([\w-]+)/i)?.[1];
  if (!cs) cs = new TextDecoder('latin1').decode(buf.slice(0, 300)).match(/encoding=["']([\w-]+)["']/i)?.[1];
  try { return new TextDecoder(cs || 'utf-8').decode(buf); } catch { return new TextDecoder().decode(buf); }
}

// Fetch and parse one feed. With `feed` (an existing subscription) it sends a conditional request.
// → { notModified } | { parsed, etag, lastModified, finalUrl }
export async function fetchFeed(url, feed = null, { timeout = 20000 } = {}) {
  if (!(await hasAccess(url))) throw new NeedsAccessError([originPattern(url)]);
  const headers = { accept: ACCEPT };
  if (feed?.etag) headers['if-none-match'] = feed.etag;
  if (feed?.lastModified) headers['if-modified-since'] = feed.lastModified;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let r;
  try {
    r = await fetch(url, { headers, signal: ctl.signal, credentials: 'omit', cache: 'no-cache', redirect: 'follow' });
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The site took too long to answer.');
    throw new Error('Couldn’t reach this address. Check your connection, or the site may redirect to another domain.');
  } finally { clearTimeout(timer); }
  if (r.status === 304) return { notModified: true };
  if (!r.ok) throw new Error(r.status === 404 || r.status === 410 ? 'The feed no longer exists at this address (error ' + r.status + ').' : r.status === 403 || r.status === 401 ? `The site refused the request (error ${r.status}).` : r.status === 429 ? 'The site asked us to slow down (error 429). It will be retried later.' : `The site answered with error ${r.status}.`);
  const ct = r.headers.get('content-type') || '';
  const text = decode(await r.arrayBuffer(), ct);
  try {
    const parsed = parseFeed(text, r.url || url);
    return { parsed, etag: r.headers.get('etag') || '', lastModified: r.headers.get('last-modified') || '', finalUrl: r.url || url };
  } catch (e) {
    if (!(e instanceof NotAFeedError)) throw e;
    // An HTML page: look for the feeds it links to.
    if (/html/i.test(ct) || /^\s*<(!doctype html|html)/i.test(text)) {
      const found = feedLinksFromHTML(text, r.url || url);
      const known = knownFeeds(r.url || url);
      const all = [...found, ...known.filter(k => !found.some(f => f.url === k.url))];
      if (all.length) throw new CandidatesError(all);
      throw new NotAFeedError('No feed found on this page. Try the site’s home page, or paste the feed address itself.');
    }
    throw e;
  }
}

const normLink = l => {
  try {
    const u = new URL(l);
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_|ref$|source$)/i.test(k)) u.searchParams.delete(k);
    return (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + (u.search || '')).toLowerCase();
  } catch { return (l || '').toLowerCase(); }
};

export const allFeeds = () => db.getAll('feeds');

async function getFolders() {
  const { folders = [] } = await chrome.storage.local.get('folders');
  return folders;
}
async function setFolders(folders) { await chrome.storage.local.set({ folders }); }

// Merge a fetched feed into the store. Returns the newly added (visible, unread) items.
async function mergeItems(feed, parsed, { initial = false } = {}) {
  const s = await getSettings();
  const rules = await getRules();
  const now = Date.now();
  const autoReadBefore = s.autoReadDays ? now - s.autoReadDays * 86400e3 : 0;
  const fresh = [];
  const notifyIds = [];
  const currentIds = new Set();
  // Items without a date get "now" the first time they're seen, keeping the feed's order.
  let order = 0;
  await db.tx('items', 'readwrite', async store => {
    const get = k => new Promise(res => { const r = store.get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
    const firstByDup = k => new Promise(res => { const r = store.index('dupKey').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
    for (const p of parsed.items) {
      const id = `${feed.id}|${p.guid}`;
      currentIds.add(id);
      const old = await get(id);
      if (old) {
        // Keep state; refresh the text in case the post was edited.
        if (old.title !== p.title || old.content !== p.content || old.summary !== p.summary || old.image !== p.image) {
          store.put({ ...old, title: p.title, content: p.content, summary: p.summary, image: p.image, enclosures: p.enclosures, link: p.link || old.link, author: p.author });
        }
        continue;
      }
      const item = {
        id, feedId: feed.id, guid: p.guid, title: p.title, link: p.link, author: p.author,
        date: p.date || now - order++, added: now, content: p.content, summary: p.summary, image: p.image,
        enclosures: p.enclosures || [], read: 0, starred: 0, hidden: 0, highlight: 0, note: '',
        dupKey: p.link ? normLink(p.link) : `t:${p.title.toLowerCase()}`,
      };
      if (s.dedupe) {
        const dup = await firstByDup(item.dupKey);
        if (dup && dup.feedId !== feed.id) { item.hidden = 1; item.dupOf = dup.id; }
      }
      if (autoReadBefore && item.date < autoReadBefore) item.read = 1;
      const notify = applyActions(item, matchRules(rules, item, feed));
      store.put(item);
      if (!item.hidden && !item.read) fresh.push(item);
      if (notify && !item.hidden) notifyIds.push(item.id);
    }
  });
  await trim(feed, s.keepPerFeed, currentIds);
  return { fresh: initial ? [] : fresh, ruleNotify: initial ? [] : notifyIds };
}

// Keep at most `keep` posts per feed (newest first). Starred posts, and posts still in the
// feed (deleting those would bring them back as "new"), are never removed.
async function trim(feed, keep, currentIds) {
  if (!keep) return;
  const items = await db.getAll('items', 'feedId', feed.id);
  if (items.length <= keep) return;
  items.sort((a, b) => b.date - a.date);
  const drop = items.slice(keep).filter(i => !i.starred && !currentIds.has(i.id) && !i.note);
  if (drop.length) await db.tx('items', 'readwrite', s => { for (const i of drop) s.delete(i.id); });
}

export async function refreshFeed(feed) {
  const patch = { lastChecked: Date.now() };
  let result = { fresh: [], ruleNotify: [] };
  try {
    const r = await fetchFeed(feed.url, feed);
    if (!r.notModified) {
      result = await mergeItems(feed, r.parsed);
      Object.assign(patch, {
        etag: r.etag, lastModified: r.lastModified, title: r.parsed.title || feed.title,
        siteUrl: r.parsed.siteUrl || feed.siteUrl, icon: r.parsed.icon || feed.icon,
      });
      if (result.fresh.length) patch.lastNew = Date.now();
    }
    patch.error = ''; patch.needsAccess = false; patch.failures = 0;
  } catch (e) {
    patch.error = e.message;
    patch.needsAccess = e instanceof NeedsAccessError;
    patch.failures = (feed.failures || 0) + 1;
  }
  const cur = await db.get('feeds', feed.id);
  if (cur) await db.put('feeds', { ...cur, ...patch });
  return { ...result, feed: { ...feed, ...patch } };
}

let refreshing = null;
// Refresh every feed (4 at a time). Feeds that keep failing back off (up to every 6 hours).
export function refreshAll({ force = false, onlyIds = null } = {}) {
  if (refreshing && !onlyIds) return refreshing;
  const run = (async () => {
    const feeds = (await allFeeds()).filter(f => !onlyIds || onlyIds.includes(f.id));
    const now = Date.now();
    const due = feeds.filter(f => {
      if (force || onlyIds) return true;
      if (f.needsAccess) return false;
      const backoff = f.failures ? Math.min(360, 2 ** Math.min(f.failures, 9)) * 60e3 : 0;
      return !f.lastChecked || now - f.lastChecked >= backoff;
    });
    const results = [];
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(4, due.length) }, async () => {
      while (i < due.length) results.push(await refreshFeed(due[i++]));
    }));
    await chrome.storage.local.set({ lastRefresh: Date.now() });
    return results;
  })();
  if (!onlyIds) { refreshing = run; run.finally(() => { refreshing = null; }); }
  return run;
}
export const isRefreshing = () => !!refreshing;

// Follow a feed. `url` may also be a web page: then CandidatesError lists the feeds it offers.
export async function subscribe(url, { title = '', folder = '' } = {}) {
  const existing = (await allFeeds()).find(f => f.url === url);
  if (existing) return { feed: existing, existed: true };
  const r = await fetchFeed(url);
  const finalUrl = r.finalUrl || url;
  const dupe = (await allFeeds()).find(f => f.url === finalUrl);
  if (dupe) return { feed: dupe, existed: true };
  const feeds = await allFeeds();
  const feed = {
    id: crypto.randomUUID(), url: finalUrl, title: r.parsed.title || title || finalUrl, customTitle: '',
    siteUrl: r.parsed.siteUrl, icon: r.parsed.icon, description: r.parsed.description || '', folder: folder || '',
    order: feeds.length, notify: null, etag: r.etag, lastModified: r.lastModified, lastChecked: Date.now(),
    lastNew: 0, error: '', needsAccess: false, failures: 0, added: Date.now(),
  };
  if (folder) { const fs = await getFolders(); if (!fs.includes(folder)) await setFolders([...fs, folder]); }
  await db.put('feeds', feed);
  await mergeItems(feed, r.parsed, { initial: true });
  return { feed, existed: false };
}

export async function unsubscribe(id) {
  await db.tx(['feeds', 'items'], 'readwrite', (f, items) => {
    f.delete(id);
    const r = items.index('feedId').openCursor(IDBKeyRange.only(id));
    r.onsuccess = () => { const c = r.result; if (c) { c.delete(); c.continue(); } };
  });
}

export async function updateFeed(id, patch) {
  const f = await db.get('feeds', id);
  if (!f) return null;
  const allowed = ['customTitle', 'folder', 'notify', 'order', 'url'];
  for (const k of allowed) if (k in patch) f[k] = patch[k];
  if ('url' in patch) { f.etag = ''; f.lastModified = ''; f.error = ''; f.failures = 0; }
  if (f.folder) { const fs = await getFolders(); if (!fs.includes(f.folder)) await setFolders([...fs, f.folder]); }
  await db.put('feeds', f);
  return f;
}

export async function reorderFeeds(ids) {
  await db.tx('feeds', 'readwrite', s => {
    ids.forEach((id, order) => {
      const r = s.get(id);
      r.onsuccess = () => { if (r.result) s.put({ ...r.result, order }); };
    });
  });
}

// Folders: an ordered list of names in storage.local; feeds carry their folder's name.
export async function folders() { return getFolders(); }
export async function addFolder(name) {
  name = name.trim(); if (!name) return getFolders();
  const fs = await getFolders(); if (!fs.includes(name)) fs.push(name);
  await setFolders(fs); return fs;
}
export async function renameFolder(from, to) {
  to = to.trim(); if (!to) return getFolders();
  const fs = (await getFolders()).map(f => (f === from ? to : f)).filter((f, i, a) => a.indexOf(f) === i);
  await setFolders(fs);
  await db.tx('feeds', 'readwrite', s => {
    const r = s.openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) return; if (c.value.folder === from) c.update({ ...c.value, folder: to }); c.continue(); };
  });
  return fs;
}
export async function deleteFolder(name, { withFeeds = false } = {}) {
  await setFolders((await getFolders()).filter(f => f !== name));
  const feeds = (await allFeeds()).filter(f => f.folder === name);
  for (const f of feeds) {
    if (withFeeds) await unsubscribe(f.id);
    else await db.put('feeds', { ...f, folder: '' });
  }
}
export async function reorderFolders(names) { await setFolders(names); }

// ---------------------------------------------------------------- reading
function matches(item, q) {
  if (!q) return true;
  const hay = `${item.title}\n${item.summary}\n${item.author}\n${item.note || ''}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}

// view: all | unread | starred | highlighted; scope: feedId or folder; q: search words.
export async function listItems({ view = 'all', feedId = '', folder = '', q = '', limit = 50, offset = 0, sort = 'newest', full = false } = {}) {
  const feeds = await allFeeds();
  const byId = new Map(feeds.map(f => [f.id, f]));
  const inFolder = folder ? new Set(feeds.filter(f => f.folder === folder).map(f => f.id)) : null;
  const out = [];
  let skipped = 0, total = 0;
  const lite = i => {
    const f = byId.get(i.feedId);
    const x = { ...i, feedTitle: f ? (f.customTitle || f.title) : '', feedIcon: f?.icon || '', siteUrl: f?.siteUrl || '' };
    if (!full) delete x.content;
    return x;
  };
  await db.each('items', 'readonly', 'date', null, item => {
    if (item.hidden && view !== 'hidden') return;
    if (view === 'hidden' && !item.hidden) return;
    if (view === 'unread' && item.read) return;
    if (view === 'starred' && !item.starred) return;
    if (view === 'highlighted' && !item.highlight) return;
    if (feedId && item.feedId !== feedId) return;
    if (inFolder && !inFolder.has(item.feedId)) return;
    if (!byId.has(item.feedId)) return;
    if (!matches(item, q)) return;
    total++;
    if (skipped < offset) { skipped++; return; }
    if (out.length < limit) out.push(lite(item));
  }, sort === 'oldest' ? 'next' : 'prev');
  return { items: out, total };
}

export async function getItem(id) {
  const i = await db.get('items', id);
  if (!i) return null;
  const f = await db.get('feeds', i.feedId);
  return { ...i, feedTitle: f ? (f.customTitle || f.title) : '', feedIcon: f?.icon || '', siteUrl: f?.siteUrl || '', feedUrl: f?.url || '' };
}

export async function counts() {
  const feeds = await allFeeds();
  const perFeed = {};
  let unread = 0;
  await db.tx('items', 'readonly', async s => {
    const idx = s.index('feedUnread');
    await Promise.all(feeds.map(f => new Promise(res => {
      const r = idx.count(IDBKeyRange.only([f.id, 0, 0]));
      r.onsuccess = () => { perFeed[f.id] = r.result; unread += r.result; res(); };
      r.onerror = () => res();
    })));
  });
  const starred = await db.count('items', 'starred', 1);
  return { unread, perFeed, starred };
}

export async function setItems(ids, patch) {
  const allowed = {};
  for (const k of ['read', 'starred', 'note', 'highlight', 'hidden']) if (k in patch) allowed[k] = patch[k];
  await db.tx('items', 'readwrite', s => {
    for (const id of ids) {
      const r = s.get(id);
      r.onsuccess = () => { if (r.result) s.put({ ...r.result, ...allowed }); };
    }
  });
}

// Mark everything in a view as read. `before` (ms) limits it to posts older than that.
export async function markAllRead({ feedId = '', folder = '', view = 'all', before = 0, q = '' } = {}) {
  const feeds = await allFeeds();
  const inFolder = folder ? new Set(feeds.filter(f => f.folder === folder).map(f => f.id)) : null;
  let n = 0;
  await db.each('items', 'readwrite', 'unread', IDBKeyRange.only([0, 0]), (item, c) => {
    if (feedId && item.feedId !== feedId) return;
    if (inFolder && !inFolder.has(item.feedId)) return;
    if (view === 'starred' && !item.starred) return;
    if (view === 'highlighted' && !item.highlight) return;
    if (before && item.date >= before) return;
    if (!matches(item, q)) return;
    c.update({ ...item, read: 1 });
    n++;
  });
  return n;
}

export async function autoMarkOld() {
  const { autoReadDays } = await getSettings();
  if (!autoReadDays) return 0;
  return markAllRead({ before: Date.now() - autoReadDays * 86400e3 });
}

// Re-run rules (and the duplicate filter's "hidden" flag stays as is) over stored posts.
export async function applyRulesToAll() {
  const rules = await getRules();
  const feeds = new Map((await allFeeds()).map(f => [f.id, f]));
  let n = 0;
  await db.each('items', 'readwrite', null, null, (item, c) => {
    const acts = matchRules(rules, item, feeds.get(item.feedId));
    const next = { ...item, hidden: item.dupOf ? 1 : 0, highlight: 0 };
    applyActions(next, acts);
    if (next.hidden !== item.hidden || next.highlight !== item.highlight || next.read !== item.read || next.starred !== item.starred) { c.update(next); n++; }
  });
  return n;
}

export async function feedsWithFolders() {
  const feeds = (await allFeeds()).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.customTitle || a.title).localeCompare(b.customTitle || b.title));
  return { feeds, folders: await getFolders() };
}

export async function importFeeds(list) {
  const existing = new Set((await allFeeds()).map(f => f.url));
  const fs = await getFolders();
  let order = existing.size;
  const added = [];
  for (const x of list) {
    if (!x.url || existing.has(x.url)) continue;
    existing.add(x.url);
    if (x.folder && !fs.includes(x.folder)) fs.push(x.folder);
    const feed = {
      id: crypto.randomUUID(), url: x.url, title: x.title || x.url, customTitle: '', siteUrl: x.siteUrl || '', icon: '',
      folder: x.folder || '', order: order++, notify: null, etag: '', lastModified: '', lastChecked: 0, lastNew: 0,
      error: '', needsAccess: false, failures: 0, added: Date.now(), imported: true,
    };
    await db.put('feeds', feed);
    added.push(feed.id);
  }
  await setFolders(fs);
  return added;
}

// The first fetch of an imported feed shouldn't notify about its whole backlog.
export async function refreshImported(ids) {
  const out = [];
  for (const id of ids) {
    const f = await db.get('feeds', id);
    if (!f) continue;
    try {
      const r = await fetchFeed(f.url);
      await mergeItems(f, r.parsed, { initial: true });
      await db.put('feeds', { ...f, title: r.parsed.title || f.title, siteUrl: r.parsed.siteUrl || f.siteUrl, icon: r.parsed.icon || '', etag: r.etag, lastModified: r.lastModified, lastChecked: Date.now(), error: '', needsAccess: false, imported: false });
    } catch (e) {
      await db.put('feeds', { ...f, lastChecked: Date.now(), error: e.message, needsAccess: e instanceof NeedsAccessError, failures: 1 });
    }
    out.push(id);
  }
  return out;
}
