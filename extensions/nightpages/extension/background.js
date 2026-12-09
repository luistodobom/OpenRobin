// NightPages background (service worker in Chrome, event page in Firefox and Safari).
//
// The pages themselves do the theming (content/engine.js reads settings straight from storage).
// The background only handles what pages can't:
//   • keyboard shortcuts and the right-click / toolbar-menu entry;
//   • fetching cross-origin style sheets (pages can't read their rules; the extension's host
//     permission can fetch them, with no cookies sent);
//   • site toggles made in private windows, kept in storage.session and forgotten when the last
//     private window closes;
//   • the toolbar icon colour.
import { NP, getSettings, setSettings, toggleSite } from './lib/settings.js';
import { initThemeIcon } from './lib/theme-icon.js';

initThemeIcon();
const ENGINES = ['dynamic', 'filter', 'filterPlus', 'static'];

// ---------------------------------------------------------------- private-window site toggles
const session = chrome.storage.session;
async function getPrivateSites() {
  if (!session) return globalThis.__npPrivate || {};
  return (await session.get('privateSites')).privateSites || {};
}
async function setPrivateSite(host, on) {
  const sites = await getPrivateSites();
  sites[host] = on;
  if (session) await session.set({ privateSites: sites }); else globalThis.__npPrivate = sites;
  broadcastPrivate(sites);
}
async function broadcastPrivate(sites) {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  for (const t of tabs) if (t.incognito) chrome.tabs.sendMessage(t.id, { type: 'privateSites', sites }).catch(() => {});
}
chrome.windows?.onRemoved.addListener(async () => {
  const wins = await chrome.windows.getAll().catch(() => []);
  if (!wins.some(w => w.incognito)) {
    if (session) await session.remove('privateSites'); else globalThis.__npPrivate = {};
  }
});

// ---------------------------------------------------------------- actions
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}
async function toggleGlobal() {
  const s = await getSettings();
  await setSettings({ enabled: !s.enabled });
}
async function toggleCurrentSite(tab) {
  tab = tab || await activeTab();
  if (!tab?.url || !/^(https?|file|ftp):/.test(tab.url)) return;
  await toggleSite(tab.url, { incognito: tab.incognito });
  updateMenu(tab);
}
async function switchEngine() {
  const s = await getSettings();
  const next = ENGINES[(ENGINES.indexOf(s.theme.engine) + 1) % ENGINES.length];
  await setSettings({ theme: { ...s.theme, engine: next } });
}

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === 'toggle') toggleGlobal();
  else if (cmd === 'toggle-site') toggleCurrentSite(tab);
  else if (cmd === 'switch-engine') switchEngine();
});

// ---------------------------------------------------------------- context menu
// Created on every start (Chrome's incognito instance never gets onInstalled).
const MENU = 'np-site';
chrome.contextMenus.removeAll(() => {
  chrome.contextMenus.create({ id: MENU, type: 'checkbox', checked: true, title: 'Dark theme on this site', contexts: ['page', 'action'], documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*'] }, () => void chrome.runtime.lastError);
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU) toggleCurrentSite(tab);
});
async function updateMenu(tab) {
  if (!tab?.url) return;
  const s = await getSettings();
  const r = NP.resolve(s, tab.url, { privateSites: tab.incognito ? await getPrivateSites() : {} });
  const siteOn = r.active || r.reason === 'schedule' || r.reason === 'off';
  chrome.contextMenus.update(MENU, { checked: siteOn && r.reason !== 'site' }, () => void chrome.runtime.lastError);
}
chrome.tabs.onActivated.addListener(({ tabId }) => chrome.tabs.get(tabId).then(updateMenu, () => {}));
chrome.tabs.onUpdated.addListener((id, info, tab) => { if (info.url && tab.active) updateMenu(tab); });
chrome.storage.onChanged.addListener((c, area) => { if (area !== 'session') activeTab().then(updateMenu, () => {}); });

// ---------------------------------------------------------------- messages
const cssCache = new Map(); // url → Promise<text|null>, short-lived (per worker lifetime)
async function fetchCSS(url) {
  if (!/^https?:/i.test(url)) return null;
  if (!cssCache.has(url)) {
    cssCache.set(url, (async () => {
      try {
        const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
        if (!res.ok) return null;
        const len = Number(res.headers.get('content-length') || 0);
        if (len > 8e6) return null;
        const text = await res.text();
        return text.length > 8e6 ? null : text;
      } catch { return null; }
    })());
    if (cssCache.size > 300) cssCache.delete(cssCache.keys().next().value);
  }
  return cssCache.get(url);
}

// Small images for the "dark logo on a transparent background" check (content/engine.js).
async function fetchImage(url) {
  if (!/^https?:/i.test(url)) return null;
  try {
    const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    if (!/^image\//.test(type)) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 2e6) return null;
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return `data:${type.split(';')[0]};base64,${btoa(bin)}`;
  } catch { return null; }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'fetchImage') { fetchImage(msg.url).then(dataUrl => reply({ dataUrl })); return true; }
  if (msg.type === 'fetchCSS') { fetchCSS(msg.url).then(text => reply({ text })); return true; }
  if (msg.type === 'privateSites') { getPrivateSites().then(reply); return true; }
  if (msg.type === 'setPrivateSite') { setPrivateSite(msg.host, msg.on).then(() => reply(true)); return true; }
  if (msg.type === 'toggleSite') { toggleCurrentSite(msg.tab).then(() => reply(true)); return true; }
  return false;
});

// For tests: drive the same actions headless tests can't click.
globalThis.npToggleGlobal = toggleGlobal;
globalThis.npToggleSite = toggleCurrentSite;
globalThis.npSwitchEngine = switchEngine;
