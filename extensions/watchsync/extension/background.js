// WatchSync background (service worker in Chrome, event page in Firefox and Safari).
//
// It keeps a small registry of which tab is in which party (storage.session, so it survives the
// worker being suspended), injects the in-page agent, re-injects it after a reload or
// navigation, and handles the context menu and the toolbar badge. The connection itself lives
// in each tab's sidebar frame (pages/party.html), never here: a service worker can't hold a
// WebRTC connection.
import { initThemeIcon } from './lib/theme-icon.js';
import { getSettings } from './lib/settings.js';
import { parseInvite, stripInvite, roomId, newId } from './lib/link.js';

initThemeIcon();

const session = chrome.storage.session;
// Let the sidebar frames (extension pages) read the party, but never content scripts.
session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch?.(() => {});
const KEY = tabId => `party:${tabId}`;

async function getParty(tabId) { return (await session.get(KEY(tabId)))[KEY(tabId)] || null; }
async function allParties() {
  const all = await session.get(null);
  return Object.entries(all).filter(([k]) => k.startsWith('party:')).map(([k, v]) => ({ tabId: Number(k.slice(6)), ...v }));
}

// Recent rooms (the "persistent rooms" list). Rooms joined from a private window are not kept.
async function remember(room, page, incognito) {
  if (incognito) return;
  const id = await roomId(room.key);
  const { rooms = [] } = await chrome.storage.local.get('rooms');
  const prev = rooms.find(r => r.id === id);
  const entry = { ...prev, id, key: room.key, host: room.host, me: room.me, url: stripInvite(page.url), title: page.title || prev?.title || '', lastUsed: Date.now() };
  await chrome.storage.local.set({ rooms: [entry, ...rooms.filter(r => r.id !== id)].slice(0, 20) });
}
async function myIdFor(room, incognito) {
  if (!incognito) {
    const id = await roomId(room.key);
    const { rooms = [] } = await chrome.storage.local.get('rooms');
    const known = rooms.find(r => r.id === id)?.me;
    if (known) return known;
  }
  return null;
}

async function retry(fn, n = 3) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= n - 1 || !/cannot be edited right now|dragging/i.test(e?.message || '')) throw e;
      await new Promise(r => setTimeout(r, 150 * (i + 1)));
    }
  }
}

async function inject(tabId, url) {
  // Sites whose player must be driven through its own API (see site-main.js).
  if (url && /(^|\.)(netflix|youtube)\.com$/.test(new URL(url).hostname)) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['site-main.js'], world: 'MAIN' }).catch(() => {});
  }
  await retry(() => chrome.scripting.executeScript({ target: { tabId }, files: ['agent.js'] }));
}

// Start a new party (room given by the popup, which already copied the link) or join one.
async function enter(tabId, { room, invite }) {
  const tab = await chrome.tabs.get(tabId);
  if (invite) {
    const parsed = parseInvite(invite);
    if (!parsed) throw new Error('That isn’t a WatchSync invite link.');
    room = { ...parsed, me: null };
  }
  room.me = room.me || (await myIdFor(room, tab.incognito)) || (room.creator ? room.host : newId());
  const old = await getParty(tabId);
  if (old && old.key !== room.key) await leave(tabId);
  if (!old || old.key !== room.key) await session.remove([`chat:${tabId}`, `sync:${tabId}`]);
  const party = { key: room.key, host: room.host, me: room.me, startedAt: Date.now(), incognito: tab.incognito, url: stripInvite(tab.url || ''), nonce: newId() + newId() };
  await session.set({ [KEY(tabId)]: party });
  await remember(room, tab, tab.incognito);
  try { await inject(tabId, tab.url); } catch (e) {
    await session.remove(KEY(tabId));
    throw new Error(/cannot access|permission|chrome:\/\/|edge:\/\/|about:|webstore/i.test(e?.message || '') ? 'WatchSync can’t run on this page. Open the video page first.' : (e?.message || String(e)));
  }
  updateMenus();
  return party;
}

// Join from another page: register the party, then go to the invited page. The agent is
// injected when it finishes loading (needs the site permission the popup just asked for).
async function enterAfterNav(tabId, { invite, url }) {
  const parsed = parseInvite(invite);
  if (!parsed || !/^https?:/.test(url)) throw new Error('That isn’t a WatchSync invite link.');
  const tab = await chrome.tabs.get(tabId);
  const old = await getParty(tabId);
  if (old) await leave(tabId);
  const room = { ...parsed };
  room.me = (await myIdFor(room, tab.incognito)) || newId();
  await session.set({ [KEY(tabId)]: { key: room.key, host: room.host, me: room.me, startedAt: Date.now(), incognito: tab.incognito, url: stripInvite(url), nonce: newId() + newId() } });
  await remember(room, { url, title: '' }, tab.incognito);
  await chrome.tabs.update(tabId, { url });
  updateMenus();
  return true;
}

async function leave(tabId) {
  const party = await getParty(tabId);
  await session.remove([KEY(tabId), `chat:${tabId}`, `sync:${tabId}`, `status:${tabId}`]);
  await chrome.scripting.executeScript({ target: { tabId }, func: () => window.__watchsync?.teardown() }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  updateMenus();
  return !!party;
}

// Ask the in-page agent of a party tab to do something (reveal the sidebar, pass a message on
// to the sidebar).
function callAgent(tabId, fn, arg) {
  return chrome.scripting.executeScript({ target: { tabId }, args: [fn, arg ?? null], func: (f, a) => { window.__watchsync?.[f]?.(a); return !!window.__watchsync; } })
    .then(r => !!r?.[0]?.result).catch(() => false);
}

// Re-inject after a reload or a full navigation (needs the site permission the popup asks for;
// without it the party pauses and the popup offers "Rejoin").
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete') return;
  const party = await getParty(tabId);
  if (!party) return;
  const alive = await chrome.scripting.executeScript({ target: { tabId }, func: () => !!window.__watchsync })
    .then(r => r?.[0]?.result).catch(() => null);
  if (alive) return;
  if (alive === null) { chrome.action.setBadgeText({ tabId, text: '!' }).catch(() => {}); return; }
  inject(tabId, tab.url).catch(() => chrome.action.setBadgeText({ tabId, text: '!' }).catch(() => {}));
});
chrome.tabs.onRemoved.addListener(tabId => { session.remove([KEY(tabId), `chat:${tabId}`, `sync:${tabId}`, `status:${tabId}`]).then(updateMenus); });

// ------------------------------------------------------------------ context menu
// "Add to WatchSync queue" — only shown while a party is going on.
const MENU = { link: 'watchsync-queue-link', page: 'watchsync-queue-page' };
function createMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU.link, title: 'Add link to WatchSync queue', contexts: ['link'], visible: false });
    chrome.contextMenus.create({ id: MENU.page, title: 'Add page to WatchSync queue', contexts: ['page', 'video'], visible: false });
    updateMenus();
  });
}
async function updateMenus() {
  if (!chrome.contextMenus) return;
  const any = (await allParties()).length > 0;
  for (const id of Object.values(MENU)) chrome.contextMenus.update(id, { visible: any }, () => void chrome.runtime.lastError);
}
createMenus(); // on every start: Chrome's split incognito instance never gets onInstalled
chrome.contextMenus?.onClicked.addListener((info, tab) => queueFromMenu(info, tab));
async function queueFromMenu(info, tab) {
  const parties = await allParties();
  const target = parties.find(p => p.tabId === tab?.id) || parties.find(p => p.incognito === !!tab?.incognito) || parties[0];
  if (!target) return;
  const url = info.menuItemId === MENU.link ? info.linkUrl : (info.pageUrl || tab?.url);
  const title = info.menuItemId === MENU.link ? (info.linkText || info.selectionText || '') : (tab?.title || '');
  return callAgent(target.tabId, 'toParty', { t: 'queueAdd', url, title });
}

// ------------------------------------------------------------------ messages
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const run = async () => {
    switch (msg?.op) {
      case 'whoami': return { tabId: sender.tab?.id, incognito: !!sender.tab?.incognito, nonce: (await getParty(sender.tab?.id))?.nonce };
      case 'sidebarDefault': return { open: (await getSettings()).openSidebar };
      case 'enter': return enter(msg.tabId, msg);
      case 'enterAfterNav': return enterAfterNav(msg.tabId, msg);
      case 'leave': return leave(msg.tabId);
      case 'show': return callAgent(msg.tabId, 'reveal');
      case 'party': return getParty(msg.tabId);
      // Per-tab party storage for the sidebar frame (chat history, playback state), kept in
      // memory-only session storage. Firefox doesn't give frames storage.session directly.
      case 'sget': return ['chat', 'sync', 'status'].includes(msg.key) ? (await session.get(`${msg.key}:${msg.tabId}`))[`${msg.key}:${msg.tabId}`] ?? null : null;
      case 'sset':
        if (['chat', 'sync', 'status'].includes(msg.key) && (await getParty(msg.tabId))) await session.set({ [`${msg.key}:${msg.tabId}`]: msg.value });
        return true;
      case 'badge': {
        const tabId = sender.tab?.id ?? msg.tabId;
        chrome.action.setBadgeBackgroundColor?.({ tabId, color: '#0b57d0' })?.catch?.(() => {});
        chrome.action.setBadgeText({ tabId, text: msg.count > 1 ? String(msg.count) : '' }).catch(() => {});
        return true;
      }
      case 'navigate': {
        // The sidebar asks to follow the host: only http(s), only a tab that is in a party.
        const tabId = sender.tab?.id ?? msg.tabId;
        if (/^https?:/.test(msg.url) && (await getParty(tabId))) await chrome.tabs.update(tabId, { url: msg.url });
        return true;
      }
      case 'openOptions': return chrome.runtime.openOptionsPage();
    }
  };
  run().then(r => reply({ ok: true, result: r }), e => reply({ ok: false, error: e?.message || String(e) }));
  return true;
});

// Test hooks (headless browsers can't click the toolbar).
globalThis.wsEnter = (tabId, opts) => enter(tabId, opts);
globalThis.wsLeave = tabId => leave(tabId);
globalThis.wsMenu = (info, tab) => queueFromMenu(info, tab);
