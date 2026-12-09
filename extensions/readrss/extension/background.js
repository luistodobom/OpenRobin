// ReadRSS background: periodic refresh, unread badge, notifications, right-click menu, and the
// message API used by the popup and reader pages (see pages/api.js).
import * as core from './lib/core.js';
import { getSettings, setSettings } from './lib/settings.js';
import { initThemeIcon } from './lib/theme-icon.js';
import { pageDiscover, knownFeeds, GUESS_PATHS, feedLinksFromHTML } from './lib/discover.js';
import { getRules, setRules } from './lib/rules.js';
import { CAN_NOTIFY, CAN_SOUND, IS_CHROME } from './lib/platform.js';
import { chime } from './lib/chime.js';
import * as db from './lib/db.js';
import { fromOPML } from './lib/opml.js';

const ALARM = 'refresh';

// ---------------------------------------------------------------- schedule
async function schedule({ restart = false } = {}) {
  const { interval } = await getSettings();
  const cur = await chrome.alarms.get(ALARM);
  if (!restart && cur && cur.periodInMinutes === interval) return;
  await chrome.alarms.clear(ALARM);
  chrome.alarms.create(ALARM, { delayInMinutes: restart ? interval : 0.1, periodInMinutes: interval });
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) refresh(); });

let busy = null;
async function refresh({ force = false, onlyIds = null } = {}) {
  if (busy && !onlyIds) return busy;
  const run = (async () => {
    broadcast({ refreshing: true });
    try {
      const results = await core.refreshAll({ force, onlyIds });
      await core.autoMarkOld();
      await notifyNew(results);
      return { checked: results.length, fresh: results.reduce((n, r) => n + r.fresh.length, 0), errors: results.filter(r => r.feed.error).length };
    } finally {
      await updateBadge();
      broadcast({ refreshing: false, changed: true });
    }
  })();
  if (!onlyIds) { busy = run; run.finally(() => { busy = null; }); }
  return run;
}

// ---------------------------------------------------------------- badge
async function updateBadge() {
  const s = await getSettings();
  let text = '';
  if (s.badge) {
    const { unread } = await core.counts().catch(() => ({ unread: 0 }));
    text = unread > 999 ? '999+' : unread ? String(unread) : '';
  }
  await chrome.action.setBadgeText({ text }).catch(() => {});
  await chrome.action.setBadgeBackgroundColor?.({ color: '#0b57d0' }).catch(() => {});
  await chrome.action.setBadgeTextColor?.({ color: '#ffffff' }).catch(() => {});
  globalThis.rrBadge = text; // read by tests
}

// ---------------------------------------------------------------- notifications
async function notifyNew(results) {
  if (!CAN_NOTIFY) return;
  const s = await getSettings();
  const items = [];
  for (const r of results) {
    const on = r.feed.notify === true || (r.feed.notify !== false && s.notify);
    const pick = on ? r.fresh : r.fresh.filter(i => r.ruleNotify.includes(i.id));
    for (const i of pick) items.push({ ...i, feedTitle: r.feed.customTitle || r.feed.title });
    // Rule "notify" also covers posts the rule marked read.
    for (const id of r.ruleNotify) if (!pick.some(i => i.id === id)) {
      const i = await core.getItem(id); if (i) items.push(i);
    }
  }
  if (!items.length) return;
  items.sort((a, b) => b.date - a.date);
  const icon = chrome.runtime.getURL('icons/icon128.png');
  if (items.length <= 3) {
    for (const i of items) {
      await chrome.notifications.create(`item:${i.id}`, { type: 'basic', iconUrl: icon, title: i.feedTitle || 'New post', message: i.title, contextMessage: 'ReadRSS', priority: 0 }).catch(() => {});
    }
  } else {
    const feedsN = new Set(items.map(i => i.feedTitle)).size;
    await chrome.notifications.create('many', {
      type: 'basic', iconUrl: icon,
      title: `${items.length} new posts${feedsN > 1 ? ` in ${feedsN} feeds` : ` in ${items[0].feedTitle}`}`,
      message: items.slice(0, 3).map(i => `• ${i.title}`).join('\n'), contextMessage: 'ReadRSS', priority: 0,
    }).catch(() => {});
  }
  if (s.sound && CAN_SOUND) playChime();
}

async function playChime() {
  try {
    if (typeof document !== 'undefined') return await chime(); // Firefox event page
    if (!chrome.offscreen) return;
    const url = chrome.runtime.getURL('pages/offscreen.html');
    const has = (await chrome.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] }))?.length;
    if (!has) await chrome.offscreen.createDocument({ url, reasons: ['AUDIO_PLAYBACK'], justification: 'Play the optional new-post notification sound.' });
    await chrome.runtime.sendMessage({ offscreen: 'chime' });
    await chrome.offscreen.closeDocument().catch(() => {});
  } catch {}
}

if (CAN_NOTIFY) {
  chrome.notifications.onClicked.addListener(async id => {
    chrome.notifications.clear(id);
    if (id.startsWith('item:')) {
      const item = await core.getItem(id.slice(5));
      if (item?.link) {
        await core.setItems([item.id], { read: 1 });
        await chrome.tabs.create({ url: item.link });
        updateBadge(); broadcast({ changed: true });
        return;
      }
    }
    openReader('?view=unread');
  });
}

// ---------------------------------------------------------------- pages
async function openReader(query = '') {
  const base = chrome.runtime.getURL('pages/reader.html');
  const tabs = await chrome.tabs.query({ url: `${base}*` }).catch(() => []);
  if (tabs[0] && !query) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    await chrome.windows.update(tabs[0].windowId, { focused: true }).catch(() => {});
    return;
  }
  await chrome.tabs.create({ url: base + query });
}

// ---------------------------------------------------------------- discovery on the current tab
async function discoverTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  let found = [];
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: pageDiscover, args: [GUESS_PATHS] });
    found = res?.result || [];
  } catch {
    // Can't run in this page (browser pages, the Web Store…): fall back to URL patterns.
  }
  const known = knownFeeds(tab.url || '');
  for (const k of known) if (!found.some(f => f.url === k.url)) found.push(k);
  const { feeds } = await core.feedsWithFolders();
  const followed = new Map(feeds.map(f => [f.url, f.id]));
  return { pageUrl: tab.url, pageTitle: tab.title, feeds: found.map(f => ({ ...f, followedId: followed.get(f.url) || '' })) };
}

// ---------------------------------------------------------------- right-click menu
function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'follow-page', title: 'Follow this site with ReadRSS', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'follow-link', title: 'Follow this feed with ReadRSS', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'open-reader', title: 'Open ReadRSS', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'refresh', title: 'Check feeds now', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'mark-all', title: 'Mark all as read', contexts: ['action'] });
  });
}
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'follow-page') {
    // The popup shows this site's feeds with Follow buttons. Where a menu can't open the
    // popup, the reader does the same for that tab.
    try { await chrome.action.openPopup(); return; } catch {}
    openReader(`?follow=${encodeURIComponent(tab?.url || info.pageUrl)}&tab=${tab?.id ?? ''}`);
  } else if (info.menuItemId === 'follow-link') {
    openReader(`?follow=${encodeURIComponent(info.linkUrl)}`);
  } else if (info.menuItemId === 'open-reader') openReader();
  else if (info.menuItemId === 'refresh') refresh({ force: true });
  else if (info.menuItemId === 'mark-all') { await core.markAllRead(); updateBadge(); broadcast({ changed: true }); }
});

chrome.commands?.onCommand.addListener(cmd => {
  if (cmd === 'open-reader') openReader();
  if (cmd === 'refresh') refresh({ force: true });
});

// ---------------------------------------------------------------- feed indicator (optional)
// With "Show when a site has a feed" on and access to all sites, the toolbar button shows "+"
// on pages that offer a feed you don't follow yet. Only <link> tags are read.
async function checkIndicator(tabId, url) {
  const s = await getSettings();
  if (!s.indicator || !/^https?:/.test(url || '')) return;
  if (!(await chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => false))) return;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => [...document.querySelectorAll('link[rel~="alternate" i][href]')]
        .filter(l => /(rss|atom|feed)\+(xml|json)/i.test(l.type)).map(l => l.href),
    });
    const urls = [...(res?.result || []), ...knownFeeds(url).map(k => k.url)];
    const { feeds } = await core.feedsWithFolders();
    const followed = new Set(feeds.map(f => f.url));
    const unfollowed = urls.filter(u => !followed.has(u));
    await chrome.action.setBadgeText({ tabId, text: unfollowed.length ? '+' : '' });
    if (unfollowed.length) await chrome.action.setBadgeBackgroundColor({ tabId, color: '#146c2e' });
    if (unfollowed.length) await chrome.action.setTitle({ tabId, title: 'This site has a feed — click to follow' });
  } catch {}
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.status === 'complete') checkIndicator(tabId, tab.url); });

// ---------------------------------------------------------------- message API
function broadcast(msg) { chrome.runtime.sendMessage({ event: true, ...msg }).catch(() => {}); }

const after = async (p, { badge = true } = {}) => { const r = await p; if (badge) await updateBadge(); broadcast({ changed: true }); return r; };

const API = {
  settings: () => getSettings(),
  setSettings: p => setSettings(p),
  feeds: () => core.feedsWithFolders(),
  counts: () => core.counts(),
  list: q => core.listItems(q),
  item: id => core.getItem(id),
  setItems: (ids, patch) => after(core.setItems(ids, patch)),
  markAllRead: q => after(core.markAllRead(q)),
  discover: tabId => discoverTab(tabId),
  linksFromHTML: (html, base) => feedLinksFromHTML(html, base),
  subscribe: (url, opts) => after((async () => {
    const r = await core.subscribe(url, opts);
    return r;
  })()),
  unsubscribe: id => after(core.unsubscribe(id)),
  updateFeed: (id, patch) => after(core.updateFeed(id, patch), { badge: false }),
  reorderFeeds: ids => after(core.reorderFeeds(ids), { badge: false }),
  addFolder: name => after(core.addFolder(name), { badge: false }),
  renameFolder: (a, b) => after(core.renameFolder(a, b), { badge: false }),
  deleteFolder: (name, o) => after(core.deleteFolder(name, o)),
  reorderFolders: names => after(core.reorderFolders(names), { badge: false }),
  refresh: o => refresh(o),
  isRefreshing: () => !!busy,
  importFeeds: async list => {
    const ids = await core.importFeeds(list);
    broadcast({ changed: true });
    // Fetch in the background; the page shows progress through "changed" events.
    (async () => {
      broadcast({ refreshing: true });
      for (let i = 0; i < ids.length; i += 4) { await Promise.all(ids.slice(i, i + 4).map(id => core.refreshImported([id]))); broadcast({ changed: true }); }
      await updateBadge(); broadcast({ refreshing: false, changed: true });
    })();
    return ids.length;
  },
  rules: () => getRules(),
  setRules: async rules => { await setRules(rules); return true; },
  applyRules: () => after(core.applyRulesToAll()),
  lastRefresh: async () => (await chrome.storage.local.get('lastRefresh')).lastRefresh || 0,
  openReader: q => openReader(q),
  deleteEverything: () => after((async () => { await db.clearAll(); await chrome.storage.local.remove(['folders', 'rules', 'lastRefresh']); })()),
};

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (!msg?.api) return;
  const fn = API[msg.api];
  if (!fn) { reply({ ok: false, error: { message: `Unknown call ${msg.api}` } }); return; }
  Promise.resolve().then(() => fn(...(msg.args || []))).then(
    result => reply({ ok: true, result }),
    e => reply({ ok: false, error: { name: e?.name, message: e?.message || String(e), origins: e?.origins, candidates: e?.candidates } }),
  );
  return true;
});

chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'sync') return;
  if (c.interval) schedule({ restart: true });
  if (c.badge) updateBadge();
});
chrome.permissions.onAdded?.addListener(async () => {
  // Feeds that were waiting for access can be fetched now.
  const { feeds } = await core.feedsWithFolders();
  const waiting = [];
  for (const f of feeds) if (f.needsAccess && await core.hasAccess(f.url)) waiting.push(f.id);
  if (waiting.length) refresh({ onlyIds: waiting });
});

// ---------------------------------------------------------------- start
chrome.runtime.onInstalled.addListener(() => { schedule({ restart: false }); });
initThemeIcon();
createMenus();
schedule();
updateBadge();

// Test hook (Playwright drives the background directly; headless can't click the toolbar).
globalThis.rr = { core, refresh, discoverTab, updateBadge, API, schedule, db, fromOPML };
