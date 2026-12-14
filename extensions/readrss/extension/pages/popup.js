import { hydrateIcons, icon } from './icons.js';
import { api, onEvent, requestAccess, timeAgo, esc, favicon, wireImages } from './api.js';
import { normalizeInput } from '../lib/discover.js';
import { POPUP_CAN_REQUEST_PERMISSIONS } from '../lib/platform.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const LIMIT = 40;
let settings = await api('settings');
let state = { items: [], total: 0, feedsCount: 0 };

// ---------------------------------------------------------------- header buttons
$('options').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
$('reader').onclick = async () => { await api('openReader', ''); window.close(); };
$('refresh').onclick = async () => {
  $('refresh').classList.add('spin');
  try { await api('refresh', { force: true }); } finally { $('refresh').classList.remove('spin'); }
  load();
};
$('markAll').onclick = async () => {
  await api('markAllRead', {});
  load();
};
$('more').onclick = async () => { await api('openReader', settings.popupShows === 'all' ? '' : '?view=unread'); window.close(); };

// ---------------------------------------------------------------- posts
function openPost(item, e) {
  if (settings.openIn === 'reader') {
    api('openReader', `?item=${encodeURIComponent(item.id)}`).then(() => window.close());
  } else if (item.link) {
    // Background tab by default (the popup stays open to keep reading the list); Shift flips it.
    const active = (settings.openIn === 'foreground') !== !!e.shiftKey;
    chrome.tabs.create({ url: item.link, active });
    if (active) setTimeout(() => window.close(), 50);
  }
  if (!item.read) {
    item.read = 1;
    api('setItems', [item.id], { read: 1 });
    state.unread = Math.max(0, state.unread - 1);
    render();
  }
}

function rowHTML(i) {
  return `<a class="prow${i.read ? ' read' : ''}${i.highlight ? ' hl' : ''}" role="listitem" href="${esc(i.link || '#')}" data-id="${esc(i.id)}" title="${esc(i.title)}">
    ${favicon({ title: i.feedTitle, siteUrl: i.siteUrl || i.link })}
    <span class="t"><span class="title">${esc(i.title)}</span><span class="meta">${esc(i.feedTitle)} · ${timeAgo(i.date)}</span></span>
    <span class="acts">
      <button class="btn icon${i.starred ? ' on' : ''}" data-act="star" title="${i.starred ? 'Unstar' : 'Star'}" aria-label="${i.starred ? 'Unstar' : 'Star'}">${icon(i.starred ? 'starFill' : 'star')}</button>
      <button class="btn icon" data-act="read" title="${i.read ? 'Mark as unread' : 'Mark as read'}" aria-label="${i.read ? 'Mark as unread' : 'Mark as read'}">${icon(i.read ? 'dot' : 'check')}</button>
    </span>
  </a>`;
}

function render() {
  const list = $('list');
  list.innerHTML = state.items.map(rowHTML).join('');
  wireImages(list);
  const unread = state.unread;
  $('heading').innerHTML = settings.popupShows === 'all' ? 'Latest posts' : `Unread${unread ? `<span class="count">${unread}</span>` : ''}`;
  $('welcome').hidden = state.feedsCount > 0;
  $('caughtUp').hidden = !(state.feedsCount > 0 && !state.items.length);
  $('markAll').disabled = !unread;
  const more = state.total - state.items.length;
  $('foot').hidden = state.feedsCount === 0;
  $('more').textContent = more > 0 ? `See ${more} more in the reader` : 'Open reader';
}

$('list').addEventListener('click', e => {
  const row = e.target.closest('.prow'); if (!row) return;
  e.preventDefault();
  const item = state.items.find(x => x.id === row.dataset.id); if (!item) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'star') { item.starred = item.starred ? 0 : 1; api('setItems', [item.id], { starred: item.starred }); render(); return; }
  if (act === 'read') { item.read = item.read ? 0 : 1; api('setItems', [item.id], { read: item.read }); render(); return; }
  openPost(item, e);
});
$('list').addEventListener('auxclick', e => {
  const row = e.target.closest('.prow'); if (!row || e.button !== 1) return;
  e.preventDefault();
  const item = state.items.find(x => x.id === row.dataset.id);
  if (item) openPost(item, { ...e, shiftKey: false });
});

async function load() {
  const [list, counts, { feeds }] = await Promise.all([
    api('list', { view: settings.popupShows === 'all' ? 'all' : 'unread', limit: LIMIT }),
    api('counts'),
    api('feeds'),
  ]);
  state = { items: list.items, total: list.total, unread: counts.unread, feedsCount: feeds.length };
  const last = await api('lastRefresh');
  $('lastCheck').textContent = last ? `Checked ${timeAgo(last)}.` : '';
  render();
}

// ---------------------------------------------------------------- this site's feeds
let site = null;
async function follow(url, btn) {
  if (!POPUP_CAN_REQUEST_PERMISSIONS) {
    // Firefox closes the popup when a permission prompt opens: let the reader ask instead.
    await api('openReader', `?follow=${encodeURIComponent(url)}&direct=1`);
    window.close();
    return;
  }
  btn && (btn.disabled = true);
  const ok = await requestAccess([url]);
  if (!ok) { showSiteError(`ReadRSS needs permission to read ${new URL(url).hostname} to follow it.`); btn && (btn.disabled = false); return; }
  try {
    const r = await api('subscribe', url);
    const f = site.feeds.find(x => x.url === url) || site.feeds[0];
    if (f) f.followedId = r.feed.id;
    renderSite();
    load();
  } catch (e) {
    if (e.name === 'CandidatesError') {
      site.feeds = e.candidates.map(c => ({ ...c, followedId: '' }));
      renderSite(true);
    } else showSiteError(e.message);
    btn && (btn.disabled = false);
  }
}
function showSiteError(msg) {
  let el = $('site').querySelector('.serr');
  if (!el) { el = document.createElement('div'); el.className = 'serr'; $('site').appendChild(el); }
  el.textContent = msg;
}
let showAll = false;
function renderSite(expand = false) {
  if (expand) showAll = true;
  const el = $('site');
  const feeds = site?.feeds || [];
  if (!feeds.length) { el.hidden = true; return; }
  el.hidden = false;
  let host = ''; try { host = new URL(site.pageUrl).hostname.replace(/^www\./, ''); } catch {}
  const shown = showAll ? feeds : feeds.slice(0, 2);
  el.innerHTML = shown.map((f, n) => `
    <div class="srow">
      <span class="ri">${icon('rss')}</span>
      <span class="t"><b>${esc(f.title && !/^(rss|atom|feed|rss feed|atom feed)$/i.test(f.title) ? f.title : `${host} ${f.type ? f.type.replace('JSON Feed', 'feed') : 'feed'}`)}</b><small>${n === 0 && !f.followedId ? `${esc(host)} has a feed` : esc(f.url.replace(/^https?:\/\//, ''))}</small></span>
      ${f.followedId ? `<span class="following">${icon('check')}Following</span>` : `<button class="btn primary" data-url="${esc(f.url)}">Follow</button>`}
    </div>`).join('') + (feeds.length > shown.length ? `<div class="more-feeds"><button id="moreFeeds">${feeds.length - shown.length} more feed${feeds.length - shown.length > 1 ? 's' : ''} on this site</button></div>` : '');
  hydrateIcons(el);
  $('moreFeeds')?.addEventListener('click', () => renderSite(true));
}
$('site').addEventListener('click', e => {
  const b = e.target.closest('button[data-url]');
  if (b) follow(b.dataset.url, b);
});

// "Add" box shown before anything is followed.
$('addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('addInput').value.trim();
  const url = normalizeInput(text);
  $('addErr').hidden = true;
  if (!url) { await api('openReader', `?add=${encodeURIComponent(text)}`); window.close(); return; }
  if (!POPUP_CAN_REQUEST_PERMISSIONS) { await api('openReader', `?follow=${encodeURIComponent(url)}&direct=1`); window.close(); return; }
  const ok = await requestAccess([url]);
  if (!ok) { $('addErr').textContent = `ReadRSS needs permission to read ${new URL(url).hostname}.`; $('addErr').hidden = false; return; }
  try {
    await api('subscribe', url);
    $('addInput').value = '';
    load();
  } catch (err) {
    if (err.name === 'CandidatesError') {
      site = { pageUrl: url, feeds: err.candidates.map(c => ({ ...c, followedId: '' })) };
      renderSite(true);
    } else { $('addErr').textContent = err.message; $('addErr').hidden = false; }
  }
});

onEvent(m => {
  if ('refreshing' in m) $('refresh').classList.toggle('spin', m.refreshing);
  if (m.changed) load();
});

await load();
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (tab && /^https?:/.test(tab.url || tab.pendingUrl || 'https:')) {
  api('discover', tab.id).then(r => { site = r; renderSite(); }).catch(() => {});
}
if (await api('isRefreshing')) $('refresh').classList.add('spin');
globalThis.rrPopupReady = true;
