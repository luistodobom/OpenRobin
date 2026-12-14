import { hydrateIcons, icon, initPageChrome, toast } from './icons.js';
import { formatBytes, formatDuration } from '../lib/util.js';
import { CAN_DOWNLOAD, CAN_SHOW_FOLDER } from '../lib/platform.js';
import { initHost, hostBusy } from '../lib/host.js';

hydrateIcons();
initPageChrome();
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const send = msg => chrome.runtime.sendMessage(msg);

// Firefox and Safari: this tab, opened with ?host=1, is where streams are downloaded and merged.
const IS_HOST = new URLSearchParams(location.search).has('host');
if (IS_HOST) {
  initHost();
  $('hostNote').hidden = false;
  addEventListener('beforeunload', e => { if (hostBusy()) { e.preventDefault(); e.returnValue = ''; } });
}

let view = location.hash === '#saved' ? 'saved' : 'downloads';
let history = [], saved = [], jobs = [];
const exists = new Map(); // downloadId → file still on disk

function paintNav() {
  for (const a of document.querySelectorAll('.nav-item[data-view]')) {
    const on = a.dataset.view === view;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  $('pageTitle').textContent = view === 'saved' ? 'Saved for later' : 'Downloads';
  document.title = `${view === 'saved' ? 'Saved for later' : 'Downloads'} · SaveVideo`;
  $('q').placeholder = view === 'saved' ? 'Search saved videos' : 'Search downloads';
  $('openFolder').hidden = !CAN_SHOW_FOLDER || view === 'saved';
}
addEventListener('hashchange', () => { view = location.hash === '#saved' ? 'saved' : 'downloads'; paintNav(); render(); });

function dayLabel(t) {
  const d = new Date(t), now = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (same(d, now)) return 'Today';
  if (same(d, y)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}
const thumbHTML = (thumb, kind) => thumb ? `<img src="${esc(thumb)}" alt="" referrerpolicy="no-referrer">` : icon(kind === 'audio' ? 'audio' : kind === 'subs' ? 'subs' : 'video');

function jobCard(j) {
  const p = j.progress || {};
  const active = j.state === 'running' || j.state === 'starting';
  const pct = p.total ? p.done / p.total : 0;
  const line = j.state === 'error' ? esc(j.error) : j.stopping ? 'Stopping…' : p.live ? `Recording · ${formatDuration(p.seconds)} · ${formatBytes(p.bytes || 0)}` : p.total ? `${Math.round(pct * 100)}% · ${formatBytes(p.bytes || 0)}` : esc(p.step || 'Starting…');
  const stream = j.kind === 'hls' || j.kind === 'dash';
  return `<div class="dl ${j.state}" data-job="${j.id}">
    <div class="ic">${thumbHTML(j.thumb, j.mode)}</div>
    <div class="main">
      <div class="name">${esc(j.title)}</div>
      ${j.pageUrl ? `<a class="src" href="${esc(j.pageUrl)}" target="_blank" rel="noopener">${esc(j.pageUrl)}</a>` : ''}
      ${active ? `<div class="bar"><i style="width:${Math.round(pct * 100)}%"></i></div>` : ''}
      <div class="sub">${line}</div>
      ${active && !j.stopping ? `<div class="acts">${stream ? `<button class="btn tonal" data-act="keep">${j.live ? 'Stop & save' : 'Stop & save what’s done'}</button>` : ''}<button class="btn" data-act="cancel">Cancel</button></div>` : ''}
    </div>
    <div class="side"></div>
  </div>`;
}

function render() {
  const q = $('q').value.trim().toLowerCase();
  const act = view === 'downloads' ? jobs.filter(j => j.state === 'running' || j.state === 'starting' || j.state === 'error') : [];
  $('active').innerHTML = act.length ? `<h3 class="date">In progress</h3>${act.map(jobCard).join('')}` : '';
  const list = view === 'saved' ? saved : history;
  const hits = list.filter(e => !q || `${e.title} ${e.filename || ''} ${e.pageUrl}`.toLowerCase().includes(q));
  let html = '', last = '';
  for (const e of hits) {
    const day = dayLabel(e.date);
    if (day !== last) { html += `<h3 class="date">${esc(day)}</h3>`; last = day; }
    if (view === 'saved') {
      const it = e.item;
      const what = [it.kind === 'hls' ? 'HLS stream' : it.kind === 'dash' ? 'DASH stream' : (it.ext || it.kind).toUpperCase(), it.duration ? formatDuration(it.duration) : '', it.size ? formatBytes(it.size) : ''].filter(Boolean).join(' · ');
      html += `<div class="dl" data-saved="${e.id}">
        <div class="ic">${thumbHTML(e.thumb, it.kind)}</div>
        <div class="main">
          <div class="name">${esc(e.title)}</div>
          <a class="src" href="${esc(e.pageUrl)}" target="_blank" rel="noopener">${esc(e.pageUrl)}</a>
          <div class="sub">${esc(what)}</div>
          <div class="acts"><button class="btn primary" data-act="dl">${icon('download')}Download</button><button class="btn" data-act="page">Open page</button></div>
        </div>
        <div class="side"><button class="btn icon" data-act="remove" title="Remove from list" aria-label="Remove from list">${icon('x')}</button></div>
      </div>`;
    } else {
      const gone = e.downloadId != null && exists.get(e.downloadId) === false;
      html += `<div class="dl" data-hist="${e.id}">
        <div class="ic">${thumbHTML(e.thumb, e.mode)}</div>
        <div class="main">
          <div class="name${gone ? ' gone' : ''}">${esc(e.filename)}</div>
          ${e.pageUrl ? `<a class="src" href="${esc(e.pageUrl)}" target="_blank" rel="noopener">${esc(e.pageUrl)}</a>` : ''}
          <div class="sub">${esc([gone ? 'Deleted' : '', e.size ? formatBytes(e.size) : '', e.quality].filter(Boolean).join(' · '))}</div>
          ${!gone && CAN_SHOW_FOLDER && e.downloadId != null ? '<div class="acts"><button class="btn" data-act="show">Show in folder</button></div>' : ''}
        </div>
        <div class="side"><button class="btn icon" data-act="remove" title="Remove from list" aria-label="Remove from list">${icon('x')}</button></div>
      </div>`;
    }
  }
  $('listing').innerHTML = html;
  for (const img of document.querySelectorAll('.ic img')) img.onerror = () => { img.replaceWith(Object.assign(document.createElement('span'), { innerHTML: icon('video') })); };
  const empty = !list.length && !act.length;
  $('empty').hidden = !empty;
  $('noMatch').hidden = empty || !!hits.length || !list.length;
  $('emptyTitle').textContent = view === 'saved' ? 'Videos you save for later appear here' : 'Files you download appear here';
  $('emptyText').textContent = view === 'saved' ? 'In the SaveVideo menu, choose “Save for later” on a video.' : 'Click the SaveVideo button on a page with a video.';
}

async function load() {
  const [l, s] = await Promise.all([chrome.storage.local.get(['history', 'saved']), chrome.storage.session.get('jobs').catch(() => ({}))]);
  history = l.history || []; saved = l.saved || []; jobs = (s.jobs || []).slice().reverse();
  if (CAN_DOWNLOAD) {
    const ids = history.map(h => h.downloadId).filter(id => id != null && !exists.has(id));
    if (ids.length) {
      const found = await chrome.downloads.search({}).catch(() => []);
      const byId = new Map(found.map(d => [d.id, d]));
      for (const id of ids) exists.set(id, byId.has(id) ? byId.get(id).exists !== false : false);
    }
  }
  render();
}
chrome.storage.onChanged.addListener((c, area) => { if ((area === 'local' && (c.history || c.saved)) || (area === 'session' && c.jobs)) load(); });

$('q').addEventListener('input', render);
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const card = b.closest('.dl');
  if (card?.dataset.job) { b.disabled = true; await send({ type: 'stop', id: card.dataset.job, reason: b.dataset.act }); return; }
  if (card?.dataset.hist) {
    const h = history.find(x => x.id === card.dataset.hist);
    if (b.dataset.act === 'show') chrome.downloads.show(h.downloadId);
    if (b.dataset.act === 'remove') { history = history.filter(x => x !== h); await chrome.storage.local.set({ history }); }
    return;
  }
  if (card?.dataset.saved) {
    const s = saved.find(x => x.id === card.dataset.saved);
    if (b.dataset.act === 'page') chrome.tabs.create({ url: s.pageUrl });
    if (b.dataset.act === 'remove') { saved = saved.filter(x => x !== s); await chrome.storage.local.set({ saved }); }
    if (b.dataset.act === 'dl') {
      b.disabled = true;
      const r = await send({ type: 'download-saved', id: s.id });
      b.disabled = false;
      if (r?.error) toast(r.error, 5000); else { toast('Downloading…'); location.hash = ''; }
    }
  }
});

// Page menu
const menu = $('pageMenu');
$('moreBtn').addEventListener('click', e => { e.stopPropagation(); menu.classList.toggle('open'); if (menu.classList.contains('open')) menu.querySelector('button:not([hidden])')?.focus(); });
document.addEventListener('click', e => { if (!e.target.closest('#pageMenu')) menu.classList.remove('open'); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') menu.classList.remove('open'); });
$('openFolder').onclick = () => { menu.classList.remove('open'); chrome.downloads.showDefaultFolder(); };
$('clearAll').onclick = async () => {
  menu.classList.remove('open');
  const what = view === 'saved' ? 'saved videos' : 'download history';
  if (!confirm(`Clear the ${what}? Files you downloaded stay on your computer.`)) return;
  if (view === 'saved') await chrome.storage.local.set({ saved: [] });
  else { await chrome.storage.local.set({ history: [] }); await send({ type: 'clear-jobs' }); }
  toast('Cleared');
};

paintNav();
load();
