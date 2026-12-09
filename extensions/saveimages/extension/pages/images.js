// The image list. One page, three places:
//   popup       (toolbar button)            images of the active tab
//   ?panel=1    (Chrome side panel / Firefox sidebar)  follows the active tab
//   ?tab=<id>   (a tab of its own)          images of that tab
import { hydrateIcons, icon, toast } from './icons.js';
import { getSettings, setSettings, DEFAULTS, FORMATS, FORMAT_LABELS, KINDS, SOURCES, SEARCH_ENGINES } from '../lib/settings.js';
import { filterSort, kindOf, baseName, urlExt, formatBytes, namesFor, zipName } from '../lib/images.js';
import { scanTab, loadMore, locateOnPage, NeedsAccess } from '../lib/scan.js';
import { originsFor, prepare, saveWithLink, canEncodeWebp } from '../lib/save.js';
import { CAN_DOWNLOAD, CAN_SIDE_PANEL, openSidePanel } from '../lib/platform.js';

const params = new URLSearchParams(location.search);
const MODE = params.has('panel') ? 'panel' : params.has('tab') ? 'tab' : 'popup';
document.documentElement.classList.add({ popup: 'popup', panel: 'panelmode', tab: 'tabmode' }[MODE]);
hydrateIcons();
const $ = id => document.getElementById(id);
const grid = $('grid');

let s = await getSettings();
let tab = null;            // the tab being shown
let windowId = null;
let page = { url: '', title: '' };
let all = [];              // every image found, in page order
let byUrl = new Map();
let visible = [];          // after filters and sort
let allTabs = false;
let query = '';
const selected = new Set(); // urls
const tiles = new Map();    // url -> tile element (kept so thumbnails load once)
let lastClicked = null;
let scanning = 0;

// ------------------------------------------------------------------ header buttons
if (MODE !== 'popup') document.title = 'Images · SaveImages';
if (MODE === 'tab') $('openTab').remove();
if (MODE === 'panel' || !CAN_SIDE_PANEL) $('panel').remove();
if (!canEncodeWebp()) { $('convertTo').querySelector('[value="webp"]').remove(); $('itemMenu').querySelector('[data-act="save-webp"]').remove(); if (s.convertTo === 'webp') s.convertTo = 'original'; }
const closePopup = () => { if (MODE === 'popup') window.close(); };

$('options').onclick = () => { chrome.runtime.openOptionsPage(); closePopup(); };
$('openTab')?.addEventListener('click', () => {
  chrome.tabs.create({ url: `pages/images.html?tab=${tab.id}`, index: tab.index + 1, openerTabId: tab.id });
  closePopup();
});
$('panel')?.addEventListener('click', () => {
  // Must be the first thing the click does (the side panel opens only from a user gesture).
  openSidePanel(windowId).then(closePopup, e => toast(String(e.message || e)));
});
$('area').onclick = async () => {
  if (MODE !== 'popup') await chrome.tabs.update(tab.id, { active: true });
  const p = chrome.runtime.sendMessage({ type: 'area', tabId: tab.id });
  if (MODE === 'popup') return setTimeout(() => window.close(), 50); // the page needs the focus to drag
  const res = await p;
  if (res?.error) toast(`Couldn’t capture the area: ${res.error}`);
  else if (res?.saved) toast('Area saved as PNG');
};
$('loadMore').onclick = async () => {
  $('loadMore').disabled = true;
  const t = toast('Scrolling the page to load more images…', 0);
  try { await loadMore(tab); await scan(); t.done(`${all.length} images found`); } catch (e) { t.done(e.message || String(e)); }
  $('loadMore').disabled = false;
};
$('allTabs').onclick = async () => {
  if (!allTabs) {
    // Reading other tabs needs access to their sites. Asked right from the click.
    const ok = await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
    if (!ok) return toast('Images from other tabs need permission to read those sites.');
  }
  allTabs = !allTabs;
  $('allTabs').setAttribute('aria-pressed', String(allTabs));
  scan();
};

// ------------------------------------------------------------------ scanning
async function currentTab() {
  if (MODE === 'tab') return chrome.tabs.get(Number(params.get('tab')));
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t;
}

async function scan() {
  const my = ++scanning;
  if (!all.length) showState('loading');
  try {
    tab = await currentTab();
    windowId = tab.windowId;
    let res;
    if (allTabs) {
      const ts = (await chrome.tabs.query({ windowId })).filter(t => !t.discarded && /^(https?|file):/.test(t.url || ''));
      const parts = await Promise.allSettled(ts.map(t => scanTab(t)));
      const items = [], seen = new Set();
      for (const p of parts) if (p.status === 'fulfilled') for (const it of p.value.items) if (!seen.has(it.url)) { seen.add(it.url); items.push({ ...it, order: items.length }); }
      res = { items, page: { url: tab.url, title: `${ts.length} tabs` } };
    } else res = await scanTab(tab);
    if (my !== scanning) return;
    page = res.page;
    setItems(res.items);
  } catch (e) {
    if (my !== scanning) return;
    setItems([], true);
    if (e instanceof NeedsAccess) showState('access', e);
    else showState('error', e);
  }
}

function setItems(items, keepState) {
  const old = byUrl;
  all = items;
  byUrl = new Map(items.map(i => [i.url, i]));
  for (const it of items) {
    const prev = old.get(it.url);
    if (prev?.sizeExact) { it.w = prev.w; it.h = prev.h; it.sizeExact = true; }
    if (prev?.broken) it.broken = true;
    const tile = tiles.get(it.url);
    if (tile) tile._url = it.url;
  }
  for (const u of [...selected]) if (!byUrl.has(u)) selected.delete(u);
  for (const [u, t] of tiles) if (!byUrl.has(u)) { t.querySelector('img').src = ''; tiles.delete(u); }
  for (const it of items) tileFor(it);
  if (!keepState) { hideState(); render(true); }
}

// ------------------------------------------------------------------ tiles
function tileFor(it) {
  let el = tiles.get(it.url);
  if (el) return el;
  el = document.createElement('div');
  el.className = 'tile';
  el.tabIndex = 0;
  el.setAttribute('role', 'option');
  el._url = it.url;
  el.innerHTML = `<input type="checkbox" class="check" tabindex="-1" aria-hidden="true">
    <div class="thumb"><img alt="" decoding="async"></div>
    <div class="meta"><span class="name"></span><span class="url"></span><span class="dims"></span><span class="bytes"></span><span class="fmt"></span></div>
    <div class="acts"><button class="btn icon dl" title="Download" aria-label="Download" tabindex="-1">${icon('download')}</button><button class="btn icon more" title="More actions" aria-label="More actions" aria-haspopup="menu">${icon('more')}</button></div>`;
  const img = el.querySelector('img');
  // Every image loads (also when filtered out), so its real size is known for the filters.
  img.onload = () => {
    const cur = byUrl.get(el._url);
    if (cur && img.naturalWidth && img.naturalHeight) { cur.w = img.naturalWidth; cur.h = img.naturalHeight; cur.sizeExact = true; }
    paintTile(el); scheduleRender();
  };
  img.onerror = () => { const cur = byUrl.get(el._url); if (cur) cur.broken = true; scheduleRender(); };
  img.src = it.url;
  tiles.set(it.url, el);
  return el;
}

function shortUrl(u) {
  if (u.startsWith('data:')) return `Embedded ${u.startsWith('data:image/svg') ? 'SVG' : 'image'}`;
  try { const x = new URL(u); return x.hostname + x.pathname; } catch { return u; }
}

function paintTile(el) {
  const it = byUrl.get(el._url);
  if (!it) return;
  const dims = it.w && it.h ? `${it.w} × ${it.h}` : '';
  const fmt = FORMAT_LABELS[it.format] || (urlExt(it.url) || '').toUpperCase();
  const name = baseName(it.url) + (urlExt(it.url) ? `.${urlExt(it.url)}` : '');
  el.querySelector('.dims').textContent = dims || '…';
  el.querySelector('.fmt').textContent = fmt;
  el.querySelector('.name').textContent = it.alt || name;
  el.querySelector('.url').textContent = shortUrl(it.url);
  el.querySelector('.bytes').textContent = formatBytes(it.bytes);
  el.title = `${it.alt ? it.alt + '\n' : ''}${shortUrl(it.url)}`;
  el.setAttribute('aria-label', [it.alt || name, dims, fmt].filter(Boolean).join(', '));
  const sel = selected.has(it.url);
  el.classList.toggle('sel', sel);
  el.setAttribute('aria-selected', String(sel));
  el.querySelector('.check').checked = sel;
}

// ------------------------------------------------------------------ render
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => { renderQueued = false; render(); }, 120);
}

let lastOrder = '';
function render(force) {
  visible = filterSort(all, s, query);
  const order = visible.map(i => i.url).join('\n');
  if (force || order !== lastOrder) {
    lastOrder = order;
    const frag = document.createDocumentFragment();
    for (const it of visible) { const t = tileFor(byUrl.get(it.url) || it); paintTile(t); frag.appendChild(t); }
    grid.replaceChildren(frag);
  }
  grid.className = `grid ${s.layout}${visible.some(i => selected.has(i.url)) ? ' selecting' : ''}`;
  for (const b of $('layout').children) b.classList.toggle('on', b.dataset.v === s.layout);
  $('sort').value = s.sort;
  $('convertTo').value = s.convertTo;
  $('zip').checked = !!s.zip;
  paintChips();
  paintFooter();
  if ($('state').dataset.kind === 'loading') return;
  if (!$('state').hidden && ['access', 'error'].includes($('state').dataset.kind)) return;
  if (!all.filter(i => !i.broken).length) showState('empty');
  else if (!visible.length) showState('filtered');
  else hideState();
}

function paintFooter() {
  const sel = visible.filter(i => selected.has(i.url));
  const n = sel.length, total = visible.length;
  const hidden = all.filter(i => !i.broken).length - total;
  $('count').textContent = n ? `${n} of ${total} selected` : `${total} image${total === 1 ? '' : 's'}${hidden > 0 ? ` · ${hidden} hidden by filters` : ''}`;
  $('selAll').checked = n > 0 && n === total;
  $('selAll').indeterminate = n > 0 && n < total;
  $('selAll').disabled = !total;
  $('dlLabel').textContent = n ? `Download ${n}` : total ? `Download all ${total}` : 'Download';
  $('download').disabled = !total;
}

// ------------------------------------------------------------------ states
function showState(kind, info) {
  const st = $('state');
  st.dataset.kind = kind;
  st.hidden = false;
  grid.hidden = true;
  const ic = $('stateIcon'), title = $('stateTitle'), text = $('stateText'), allow = $('stateAllow');
  allow.hidden = true; $('stateClear').hidden = true;
  if (kind === 'loading') { ic.innerHTML = '<div class="spinner" role="progressbar" aria-label="Finding images"></div>'; title.textContent = 'Finding images…'; text.textContent = ''; return; }
  if (kind === 'empty') { ic.innerHTML = icon('image'); title.textContent = 'No images on this page'; text.textContent = 'If the page loads images as you scroll, try Load more images.'; return; }
  if (kind === 'filtered') { ic.innerHTML = icon('filter'); title.textContent = 'No images match your filters'; text.textContent = `${all.length} image${all.length === 1 ? ' is' : 's are'} hidden.`; $('stateClear').hidden = false; return; }
  ic.innerHTML = icon('info');
  if (kind === 'access') {
    const everywhere = info.origin === '<all_urls>';
    title.textContent = 'Allow SaveImages to read this page';
    text.textContent = MODE === 'panel'
      ? 'The side panel can read a tab once you allow its site, or all sites.'
      : 'The browser didn’t give SaveImages access to this page.';
    allow.hidden = false;
    allow.textContent = everywhere ? 'Allow on all sites' : `Allow on ${info.host}`;
    allow.onclick = async () => {
      const ok = await chrome.permissions.request({ origins: [info.origin] }).catch(() => false);
      if (ok) { hideState(); scan(); }
    };
    return;
  }
  title.textContent = 'Can’t read this page';
  text.textContent = info?.message || String(info || 'Something went wrong.');
}
function hideState() { $('state').hidden = true; $('state').dataset.kind = ''; grid.hidden = false; }
$('stateClear').onclick = () => clearFilters();

// ------------------------------------------------------------------ selection
function toggle(url, on = !selected.has(url)) { if (on) selected.add(url); else selected.delete(url); }
grid.addEventListener('click', e => {
  const tile = e.target.closest('.tile');
  if (!tile) return;
  const url = tile._url;
  if (e.target.closest('.dl')) return saveItems([byUrl.get(url)], { zip: false, convertTo: 'original' });
  if (e.target.closest('.more')) return openMenu($('itemMenu'), e.target.closest('.more'), url);
  if (e.shiftKey && lastClicked) {
    const a = visible.findIndex(i => i.url === lastClicked), b = visible.findIndex(i => i.url === url);
    if (a >= 0 && b >= 0) { const on = !selected.has(url) || selected.has(lastClicked); for (const it of visible.slice(Math.min(a, b), Math.max(a, b) + 1)) toggle(it.url, on); }
  } else toggle(url);
  lastClicked = url;
  for (const t of grid.children) paintTile(t);
  render();
});
grid.addEventListener('dblclick', e => {
  const tile = e.target.closest('.tile');
  if (tile && !e.target.closest('.acts')) doAction('open', byUrl.get(tile._url));
});
grid.addEventListener('keydown', e => {
  const tile = e.target.closest('.tile');
  if ((e.key === 'a' || e.key === 'A') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); for (const it of visible) selected.add(it.url); for (const t of grid.children) paintTile(t); render(); return; }
  if (!tile || e.target !== tile) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); tile.click(); }
  const tiles_ = [...grid.children], i = tiles_.indexOf(tile);
  const cols = s.layout === 'list' ? 1 : Math.max(1, Math.round(grid.clientWidth / tile.offsetWidth));
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + cols, ArrowUp: i - cols }[e.key];
  if (to !== undefined && tiles_[to]) { e.preventDefault(); tiles_[to].focus(); }
});
$('selAll').onchange = e => {
  for (const it of visible) toggle(it.url, e.target.checked);
  for (const t of grid.children) paintTile(t);
  render();
};

// ------------------------------------------------------------------ menus
let openMenuEl = null, menuAnchor = null, menuUrl = null;
function openMenu(menu, anchor, url = null) {
  if (openMenuEl === menu && menuAnchor === anchor) return closeMenu();
  closeMenu();
  openMenuEl = menu; menuAnchor = anchor; menuUrl = url;
  if (menu.id === 'itemMenu') paintItemMenu(byUrl.get(url));
  if (menu.id !== 'itemMenu') paintFilterMenus();
  menu.classList.add('open');
  anchor.setAttribute('aria-expanded', 'true');
  const r = anchor.getBoundingClientRect(), m = menu.getBoundingClientRect();
  let x = menu.id === 'itemMenu' ? r.right - m.width : r.left, y = r.bottom + 4;
  if (y + m.height > innerHeight - 8) y = Math.max(8, r.top - m.height - 4);
  x = Math.min(Math.max(8, x), innerWidth - m.width - 8);
  menu.style.left = `${x}px`; menu.style.top = `${y}px`;
  menu.querySelector('button, input')?.focus();
}
function closeMenu() {
  if (!openMenuEl) return;
  openMenuEl.classList.remove('open');
  menuAnchor?.setAttribute('aria-expanded', 'false');
  const a = menuAnchor, hadFocus = openMenuEl.contains(document.activeElement);
  openMenuEl = menuAnchor = null;
  if (hadFocus) a?.focus();
}
document.addEventListener('click', e => {
  if (!openMenuEl) return;
  if (openMenuEl.contains(e.target) || menuAnchor?.contains(e.target)) return;
  closeMenu();
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && openMenuEl) { e.preventDefault(); const a = menuAnchor; closeMenu(); a?.focus(); return; }
  if (openMenuEl?.id === 'itemMenu' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const items = [...openMenuEl.querySelectorAll('button.item:not([hidden])')];
    const i = items.indexOf(document.activeElement);
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }
});
for (const chip of document.querySelectorAll('.chip-btn')) chip.addEventListener('click', () => openMenu($(chip.dataset.menu), chip));

// ------------------------------------------------------------------ filters
function checks(container, entries, chosen, all_, key) {
  container.innerHTML = '';
  for (const [k, label, n] of entries) {
    const l = document.createElement('label');
    l.innerHTML = `<input type="checkbox" value="${k}"><span>${label}</span><span class="n">${n}</span>`;
    l.querySelector('input').checked = !chosen.length || chosen.includes(k);
    container.appendChild(l);
  }
  container.onchange = async () => {
    const on = [...container.querySelectorAll('input:checked')].map(i => i.value);
    const shown = entries.map(e => e[0]);
    let v = on.length === shown.length ? [] : on.length ? on : ['none'];
    if (key === 'sources') v = on.length === shown.length ? all_ : on.length ? on : ['none'];
    await update({ [key]: v });
  };
}
function paintFilterMenus() {
  const count = f => all.filter(f).length;
  const fmts = FORMATS.map(f => [f, FORMAT_LABELS[f], count(i => (i.format || 'other') === f)]).filter(e => e[2] || s.formats.includes(e[0]));
  checks($('typeChecks'), fmts, s.formats.filter(f => f !== 'none'), null, 'formats');
  checks($('kindChecks'), Object.entries(KINDS).map(([k, l]) => [k, l, count(i => kindOf(i) === k)]), s.kinds, null, 'kinds');
  const srcAll = Object.keys(SOURCES);
  checks($('sourceChecks'), Object.entries(SOURCES).map(([k, l]) => [k, l, count(i => i.source === k)]), s.sources.length === srcAll.length ? [] : s.sources, srcAll, 'sources');
  for (const k of ['minWidth', 'minHeight', 'maxWidth', 'maxHeight']) $(k).value = s[k] || '';
  $('hideTiny').checked = s.hideTiny;
  $('hideDuplicates').checked = s.hideDuplicates;
  const same = s.minWidth === s.minHeight && !s.maxWidth && !s.maxHeight;
  for (const b of document.querySelectorAll('.presets button')) b.classList.toggle('on', same && Number(b.dataset.min) === (s.minWidth || 0));
}
function chipLabel(base, list, labels) {
  const names = list.filter(x => x !== 'none').map(x => labels[x]);
  if (!names.length) return list.length ? `${base}: none` : base;
  return `${base}: ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}`;
}
function paintChips() {
  const sizeOn = !!(s.minWidth || s.minHeight || s.maxWidth || s.maxHeight);
  const size = !sizeOn ? 'Size'
    : s.minWidth === s.minHeight && !s.maxWidth && !s.maxHeight ? `Size: ${s.minWidth} px +`
      : `Size: ${s.minWidth || 0}–${s.maxWidth || '∞'} × ${s.minHeight || 0}–${s.maxHeight || '∞'}`;
  const srcAll = Object.keys(SOURCES);
  const set = (id, on, label) => { const c = $(id); c.classList.toggle('on', on); c.firstElementChild.textContent = label; };
  set('sizeChip', sizeOn, size);
  set('typeChip', s.formats.length > 0, chipLabel('Type', s.formats, FORMAT_LABELS));
  set('kindChip', s.kinds.length > 0, chipLabel('Kind', s.kinds, KINDS));
  const srcOn = s.sources.length !== srcAll.length;
  set('sourceChip', srcOn, srcOn ? chipLabel('Found in', s.sources, SOURCES) : 'Found in');
  $('clearFilters').hidden = !(sizeOn || s.formats.length || s.kinds.length || srcOn || query);
}
async function update(patch) {
  Object.assign(s, patch);
  render();
  await setSettings(patch);
}
async function clearFilters() {
  query = ''; $('q').value = '';
  await update({ minWidth: 0, minHeight: 0, maxWidth: 0, maxHeight: 0, formats: [], kinds: [], sources: DEFAULTS.sources });
  if (openMenuEl) paintFilterMenus();
}
$('clearFilters').onclick = clearFilters;
for (const k of ['minWidth', 'minHeight', 'maxWidth', 'maxHeight']) $(k).addEventListener('input', e => update({ [k]: Math.max(0, Number(e.target.value) || 0) }).then(paintFilterMenus.bind(null)));
document.querySelector('.presets').addEventListener('click', e => {
  const v = e.target.dataset?.min; if (v === undefined) return;
  update({ minWidth: Number(v), minHeight: Number(v), maxWidth: 0, maxHeight: 0 }).then(paintFilterMenus);
});
$('hideTiny').onchange = e => update({ hideTiny: e.target.checked });
$('hideDuplicates').onchange = e => update({ hideDuplicates: e.target.checked });
$('sort').onchange = e => update({ sort: e.target.value });
$('layout').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v) update({ layout: v }); });
$('convertTo').onchange = e => update({ convertTo: e.target.value });
$('zip').onchange = e => update({ zip: e.target.checked });
let qTimer;
$('q').addEventListener('input', e => { clearTimeout(qTimer); qTimer = setTimeout(() => { query = e.target.value; render(); }, 120); });

// ------------------------------------------------------------------ per-image actions
function paintItemMenu(it) {
  const http = /^https?:/.test(it.url);
  const m = $('itemMenu');
  const engine = SEARCH_ENGINES[s.searchEngine] || SEARCH_ENGINES.google;
  m.querySelector('[data-act="search"]').lastChild.nodeValue = `Search with ${engine.label}`;
  m.querySelector('[data-act="search"]').hidden = !http;
  m.querySelector('[data-act="locate"]').hidden = it.ref < 0;
  m.querySelector('[data-act="copy"]').lastChild.nodeValue = http ? 'Copy image URL' : 'Copy image as data URL';
}
$('itemMenu').addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  const it = byUrl.get(menuUrl);
  closeMenu();
  if (it) doAction(act, it);
});

async function openStudio(it, extra = '') {
  const q = new URLSearchParams({ title: page.title || '', page: page.url || '' });
  if (it.url.length > 6000) { await chrome.storage.session.set({ studioSrc: it.url }); q.set('session', '1'); } else q.set('src', it.url);
  chrome.tabs.create({ url: `pages/studio.html?${q}${extra}`, index: tab ? tab.index + 1 : undefined });
  closePopup();
}

async function doAction(act, it) {
  if (act === 'open') return /^https?:/.test(it.url) ? chrome.tabs.create({ url: it.url, index: tab.index + 1, openerTabId: tab.id }) : openStudio(it);
  if (act === 'copy') { await navigator.clipboard.writeText(it.url); return toast(it.url.startsWith('data:') ? 'Image copied as a data URL' : 'Image URL copied'); }
  if (act === 'locate') {
    if (MODE !== 'popup' || it.tabId !== tab.id) await chrome.tabs.update(it.tabId, { active: true });
    const ok = await locateOnPage(it).catch(() => false);
    if (!ok) toast('This image isn’t on the page any more');
    return;
  }
  if (act === 'download') return saveItems([it], { zip: false, convertTo: 'original' });
  if (act.startsWith('save-')) return saveItems([it], { zip: false, convertTo: act.slice(5) });
  if (act === 'edit') return openStudio(it);
  if (act === 'search') {
    const engine = SEARCH_ENGINES[s.searchEngine] || SEARCH_ENGINES.google;
    return chrome.tabs.create({ url: engine.url(it.url), index: tab.index + 1, openerTabId: tab.id });
  }
}

// ------------------------------------------------------------------ saving
$('download').onclick = () => {
  const sel = visible.filter(i => selected.has(i.url));
  saveItems((sel.length ? sel : visible).map(i => byUrl.get(i.url) || i));
};

const progressBar = $('progress');
let activeJob = null;
chrome.runtime.onMessage.addListener(msg => {
  if (msg.type === 'save-progress' && msg.job === activeJob) setProgress(msg.pct);
});
function setProgress(p) {
  progressBar.hidden = p == null;
  if (p != null) progressBar.firstChild.style.width = `${Math.round(p * 100)}%`;
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
async function saveItems(items, overrides = {}) {
  items = items.filter(Boolean);
  if (!items.length) return;
  const o = { ...s, ...overrides };
  const zip = o.zip && items.length > 1;
  // Reading the bytes (to convert, to zip, or to save at all in Safari) needs access to the
  // images' sites. Asked first thing in the click, so the browser shows its prompt.
  const needBytes = !CAN_DOWNLOAD || o.convertTo !== 'original' || zip;
  if (needBytes) {
    const origins = originsFor(items.map(i => i.url));
    if (origins.length) {
      const ok = await chrome.permissions.request({ origins }).catch(() => false);
      if (!ok) {
        const hosts = origins.map(o => o.replace(/^\w+:\/\/|\/\*$/g, ''));
        return toast(`${zip ? 'Making a ZIP' : o.convertTo !== 'original' ? 'Converting' : 'Saving'} needs permission to read images from ${hosts.slice(0, 2).join(', ')}${hosts.length > 2 ? ` and ${hosts.length - 2} more` : ''}.`, 5000);
      }
    }
  }
  const slim = items.map(i => ({ url: i.url, w: i.w, h: i.h, format: i.format, alt: i.alt }));
  const job = activeJob = Date.now() + Math.random();
  const t = toast(zip ? `Making a ZIP of ${plural(items.length, 'image')}…` : `Saving ${plural(items.length, 'image')}…`, 0);
  setProgress(0);
  $('download').disabled = true;
  try {
    let res;
    if (!CAN_DOWNLOAD) {
      // Safari: no downloads API. Read the files here and save them through links.
      const names = namesFor(slim, o, page);
      const out = await prepare(slim.map((it, i) => ({ url: it.url, stem: names[i].stem, ext: names[i].ext, w: it.w, h: it.h })),
        { convertTo: o.convertTo, quality: o.quality, zip: items.length > 1, zipName: zipName(page) }, setProgress);
      for (const f of out.files) saveWithLink(f.blob, f.name);
      res = { saved: items.length - out.failed.length, failed: out.failed.length, zip: items.length > 1 };
    } else {
      res = await chrome.runtime.sendMessage({ type: 'save', items: slim, page, overrides, job, incognito: !!tab?.incognito });
    }
    if (res?.error) throw new Error(res.error);
    if (res.needsAccess) return t.done('Permission to read the images was not granted.', 4000);
    const what = res.zip ? `ZIP with ${plural(res.saved, 'image')}` : plural(res.saved, 'image');
    t.done(res.failed ? `Saved ${what}. ${plural(res.failed, 'image')} couldn’t be saved.` : `Saved ${what}`, res.failed ? 5000 : 2600);
  } catch (e) {
    t.done(`Couldn’t save: ${e.message || e}`, 5000);
  } finally {
    setProgress(null);
    activeJob = null;
    paintFooter();
  }
}

// ------------------------------------------------------------------ live updates
chrome.storage.onChanged.addListener(async (c, area) => {
  if (area !== 'sync') return;
  s = await getSettings();
  render();
});
if (MODE === 'panel') {
  // The side panel follows the active tab of its window.
  let t;
  const later = () => { clearTimeout(t); t = setTimeout(() => { if (!allTabs) { selected.clear(); scan(); } }, 250); };
  chrome.tabs.onActivated.addListener(info => { if (info.windowId === windowId) later(); });
  chrome.tabs.onUpdated.addListener((id, info) => { if (id === tab?.id && info.status === 'complete') later(); });
}
if (MODE === 'tab') chrome.tabs.onRemoved.addListener(id => { if (id === tab?.id) showState('error', new Error('The tab was closed.')); });

render(true);
showState('loading');
await scan();
globalThis.siState = () => ({ all, visible, selected: [...selected], page, mode: MODE }); // for the UI tests
