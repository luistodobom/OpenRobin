import { hydrateIcons, icon, toast } from './icons.js';
import { formatBytes, formatDuration, hostOf, isBlockedHost, itemTitle } from '../lib/util.js';
import { BROWSER, BROWSER_NAME, CAN_DOWNLOAD, CAN_SHOW_FOLDER } from '../lib/platform.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const send = msg => chrome.runtime.sendMessage(msg);

$('downloads').onclick = () => { chrome.tabs.create({ url: 'pages/downloads.html' }); window.close(); };
$('options').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };

// The popup can also be opened as a page (tests, screenshots): ?tab=<id> picks the tab.
const forced = Number(new URLSearchParams(location.search).get('tab')) || null;
const [tab] = forced ? [await chrome.tabs.get(forced)] : await chrome.tabs.query({ active: true, currentWindow: true });
const tabId = tab?.id;
let state = { items: [], meta: {} };
let jobs = [];
const choices = new Map(); // itemId → select value (kept across re-renders)
let editing = null;

function notice(text, btn, onClick) {
  $('notice').hidden = false;
  $('noticeText').textContent = text;
  $('noticeBtn').hidden = !btn;
  if (btn) { $('noticeBtn').textContent = btn; $('noticeBtn').onclick = onClick; }
}

// ---------------------------------------------------------------- rendering
function estimate(item, bw) {
  return bw && item.duration && !item.live ? `~${formatBytes(bw * item.duration / 8)}` : '';
}
function optionsFor(item) {
  const opts = [];
  if (item.kind === 'hls' || item.kind === 'dash') {
    const video = item.variants.filter(v => v.label !== 'Audio');
    if (video.length) opts.push({ group: 'Video', list: video.map(v => ({ value: `v:${v.id}`, label: [v.label === 'Default' ? 'Video' : v.label, estimate(item, v.bandwidth)].filter(Boolean).join(' · ') })) });
    const audio = item.audios.length
      ? item.audios.map(a => ({ value: `a:${a.id}`, label: item.audios.length > 1 ? `Audio · ${a.label}` : 'Audio only' }))
      : [{ value: 'a:', label: 'Audio only' }];
    opts.push({ group: 'Audio', list: audio });
    if (item.subs.length) opts.push({ group: 'Subtitles', list: item.subs.map(s => ({ value: `s:${s.id}`, label: `Subtitles · ${s.label}` })) });
  }
  return opts;
}
function choiceOf(item) {
  const v = choices.get(item.id) || optionsFor(item)[0]?.list[0]?.value || '';
  const [k, id] = v.split(':');
  return k === 'v' ? { mode: 'video', variant: id } : k === 'a' ? { mode: 'audio', audio: id || undefined } : k === 's' ? { mode: 'subs', subs: id } : {};
}
function metaFor(item) {
  const parts = [];
  if (item.drm) return `<span class="lock">${icon('lock')}</span> Protected (DRM) — can’t be saved`;
  const type = { hls: 'HLS stream', dash: 'DASH stream', video: (item.ext || 'video').toUpperCase(), audio: (item.ext || 'audio').toUpperCase(), subtitle: 'Subtitles' }[item.kind];
  parts.push(type);
  if (item.live) parts.push('Live');
  if (item.kind === 'video' && item.height) parts.push(`${item.height}p`);
  if ((item.kind === 'hls' || item.kind === 'dash') && item.variants?.length > 1) parts.push(`${item.variants.filter(v => v.label !== 'Audio').length} qualities`);
  if (item.size) parts.push(formatBytes(item.size));
  if (item.kind === 'hls' && item.audios?.length > 1) parts.push(`${item.audios.length} audio tracks`);
  if (item.subs?.length) parts.push('Subtitles');
  return esc(parts.join(' · '));
}
function titleOf(item) {
  return itemTitle({ ...state.meta, tabTitle: state.meta.tabTitle || tab?.title }, item, state.items);
}

function renderItems() {
  const items = state.items.filter(i => !i.hidden);
  // Streams first (they're usually the main video), then files by size.
  const rank = i => (i.drm ? 3 : 0) + ({ hls: 0, dash: 0, video: 1, audio: 2, subtitle: 2.5 }[i.kind] ?? 2);
  items.sort((a, b) => rank(a) - rank(b) || (b.size || 0) - (a.size || 0) || a.detectedAt - b.detectedAt);
  const list = $('list');
  if (editing && list.querySelector('.title-input')) return; // don't interrupt a rename
  list.innerHTML = items.map(item => {
    const opts = optionsFor(item);
    const sel = choices.get(item.id);
    const dur = item.live ? '<span class="dur live">LIVE</span>' : item.duration ? `<span class="dur">${formatDuration(item.duration)}</span>` : '';
    const kindIcon = item.kind === 'audio' ? 'audio' : item.kind === 'subtitle' ? 'subs' : 'video';
    const thumb = state.meta.thumb && item.kind !== 'audio' && item.kind !== 'subtitle' ? `<img src="${esc(state.meta.thumb)}" alt="" referrerpolicy="no-referrer">` : icon(kindIcon);
    const action = item.live ? 'Record' : 'Download';
    return `<div class="media" data-id="${item.id}">
      <div class="thumb">${thumb}${dur}</div>
      <div class="body">
        <div class="title" title="${esc(titleOf(item))}">${esc(titleOf(item))}</div>
        <div class="meta">${metaFor(item)}</div>
        ${item.drm ? '' : `<div class="controls">
          ${opts.length ? `<select class="input" data-act="choice" aria-label="Quality">${opts.map(g => `<optgroup label="${g.group}">${g.list.map(o => `<option value="${o.value}"${o.value === sel ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</optgroup>`).join('')}</select>` : '<span class="spacer"></span>'}
          <button class="btn primary" data-act="download" title="${action}">${icon(item.live ? 'live' : 'download')}${action}</button>
          <button class="btn icon" data-act="more" title="More actions" aria-label="More actions" aria-haspopup="menu">${icon('more')}</button>
        </div>`}
      </div>
    </div>`;
  }).join('');
  for (const img of list.querySelectorAll('.thumb img')) img.onerror = () => img.replaceWith(Object.assign(document.createElement('span'), { innerHTML: icon('video') }));
  $('empty').hidden = items.length > 0 || !$('notice').hidden;
}

function jobLine(j) {
  const p = j.progress || {};
  if (j.state === 'error') return esc(j.error || 'Something went wrong.');
  if (j.state === 'cancelled') return 'Cancelled';
  if (j.state === 'done') return esc(`Saved · ${(j.files || []).map(f => f.name).join(', ')}`);
  if (j.stopping === 'keep') return 'Saving what’s downloaded…';
  if (j.stopping === 'cancel') return 'Cancelling…';
  if (p.step === 'Saving…') return 'Saving…';
  const bytes = p.bytes ? formatBytes(p.bytes) : '';
  if (p.live) return ['Recording', formatDuration(p.seconds), bytes].filter(Boolean).join(' · ');
  if (j.dl) return [`${Math.round(j.dl.pct * 100)}%`, `${formatBytes(j.dl.received)} of ${formatBytes(j.dl.total)}`].join(' · ');
  if (p.total) return [`${Math.round(p.done / p.total * 100)}%`, bytes].filter(Boolean).join(' · ');
  return p.step || 'Starting…';
}
function renderJobs() {
  const mine = jobs.filter(j => j.tabId === tabId || j.state === 'running' || j.state === 'starting').slice(-4).reverse();
  const box = $('jobs');
  box.hidden = !mine.length;
  box.innerHTML = mine.map(j => {
    const p = j.progress || {};
    const active = j.state === 'running' || j.state === 'starting';
    const pct = j.dl ? j.dl.pct : p.total ? p.done / p.total : 0;
    const indet = active && !pct;
    const ic = j.state === 'done' ? 'check' : j.state === 'error' ? 'error' : j.live ? 'live' : j.mode === 'audio' ? 'audio' : j.mode === 'subs' ? 'subs' : 'download';
    const stream = j.kind === 'hls' || j.kind === 'dash';
    return `<div class="job ${j.state}" data-job="${j.id}">
      <div class="thumb state-ic">${icon(ic)}</div>
      <div class="body">
        <div class="title" title="${esc(j.title)}">${esc(j.title)}</div>
        ${active ? `<div class="bar${indet ? ' indet' : ''}"><i style="width:${Math.round(pct * 100)}%"></i></div>` : ''}
        <div class="meta">${jobLine(j)}</div>
        ${active && !j.stopping ? `<div class="controls">${stream ? `<button class="btn tonal" data-act="keep">${j.live ? 'Stop & save' : 'Stop & save what’s done'}</button>` : ''}<button class="btn" data-act="cancel">Cancel</button></div>` : ''}
        ${j.state === 'done' && CAN_SHOW_FOLDER && j.files?.[0]?.downloadId != null ? '<div class="controls"><button class="btn" data-act="show">Show in folder</button></div>' : ''}
      </div>
    </div>`;
  }).join('');
}

// Chrome/Firefox direct downloads run in the browser's downloads: read their progress.
setInterval(async () => {
  if (!CAN_DOWNLOAD) return;
  let changed = false;
  for (const j of jobs) {
    if (j.downloadId == null || j.state !== 'running' || j.kind === 'hls' || j.kind === 'dash') continue;
    const [d] = await chrome.downloads.search({ id: j.downloadId });
    if (d && d.totalBytes > 0) { j.dl = { received: d.bytesReceived, total: d.totalBytes, pct: d.bytesReceived / d.totalBytes }; changed = true; }
  }
  if (changed) renderJobs();
}, 500);

// ---------------------------------------------------------------- actions
let menuFor = null;
function closeMenu() { $('itemMenu').classList.remove('open'); menuFor = null; }
document.addEventListener('click', e => { if (!e.target.closest('#itemMenu') && !e.target.closest('[data-act="more"]')) closeMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && menuFor) { closeMenu(); e.preventDefault(); } });

$('list').addEventListener('change', e => {
  if (e.target.dataset.act === 'choice') choices.set(e.target.closest('.media').dataset.id, e.target.value);
});
$('list').addEventListener('click', async e => {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.tagName === 'SELECT') return;
  const row = btn.closest('.media');
  const item = state.items.find(i => i.id === row.dataset.id);
  if (!item) return;
  if (btn.dataset.act === 'download') {
    btn.disabled = true;
    const r = await send({ type: 'download', tabId, itemId: item.id, choice: choiceOf(item) });
    btn.disabled = false;
    if (r?.error) toast(r.error, 5000);
  } else if (btn.dataset.act === 'more') {
    const m = $('itemMenu');
    if (menuFor === item.id) return closeMenu();
    menuFor = item.id;
    m.querySelector('[data-act="subs"]').hidden = !item.subs?.length;
    m.querySelector('[data-act="open"]').hidden = !(item.kind === 'video' || item.kind === 'audio');
    m.querySelector('[data-act="later"]').hidden = !!tab.incognito;
    m.classList.add('open');
    const r = btn.getBoundingClientRect();
    const h = m.offsetHeight;
    m.style.left = `${Math.max(8, r.right - m.offsetWidth)}px`;
    m.style.top = `${r.bottom + h + 8 > innerHeight + scrollY ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
    m.querySelector('button:not([hidden])').focus();
  }
});
$('itemMenu').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const item = state.items.find(i => i.id === menuFor);
  closeMenu();
  if (!item) return;
  const act = b.dataset.act;
  if (act === 'rename') return startRename(item);
  if (act === 'copy') { await navigator.clipboard.writeText(item.url).catch(() => {}); return toast('Link copied'); }
  if (act === 'open') { chrome.tabs.create({ url: item.url, index: tab.index + 1, openerTabId: tab.incognito ? undefined : tab.id }); return; }
  if (act === 'later') { const r = await send({ type: 'save-later', tabId, itemId: item.id }); return toast(r?.error || 'Saved for later · see Downloads'); }
  if (act === 'hide') { await send({ type: 'hide', tabId, itemId: item.id }); return; }
  if (act === 'subs') {
    const r = await send({ type: 'download', tabId, itemId: item.id, choice: { mode: 'subs', subs: item.subs[0].id } });
    if (r?.error) toast(r.error, 5000);
  }
});
function startRename(item) {
  const row = $('list').querySelector(`.media[data-id="${item.id}"]`);
  const t = row.querySelector('.title');
  const input = Object.assign(document.createElement('input'), { className: 'input title-input', value: titleOf(item), spellcheck: false });
  input.setAttribute('aria-label', 'File name');
  t.replaceWith(input);
  editing = item.id;
  input.focus(); input.select();
  const done = async commit => {
    if (editing !== item.id) return;
    editing = null;
    const v = input.value.trim();
    if (commit && v) { item.title = v; await send({ type: 'rename', tabId, itemId: item.id, title: v }); }
    renderItems();
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } });
  input.addEventListener('blur', () => done(true));
}

$('jobs').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.closest('.job').dataset.job;
  const j = jobs.find(x => x.id === id);
  if (b.dataset.act === 'keep' || b.dataset.act === 'cancel') { b.disabled = true; await send({ type: 'stop', id, reason: b.dataset.act }); }
  if (b.dataset.act === 'show' && j?.files?.[0]?.downloadId != null) chrome.downloads.show(j.files[0].downloadId);
});

// ---------------------------------------------------------------- load
async function loadState() {
  state = await send({ type: 'tab-state', tabId }) || { items: [], meta: {} };
  renderItems();
}
async function loadJobs() {
  const r = await chrome.storage.session.get('jobs').catch(() => ({}));
  const old = new Map(jobs.map(j => [j.id, j.dl]));
  jobs = (r.jobs || []).map(j => ({ ...j, dl: old.get(j.id) }));
  renderJobs();
}
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'session') return;
  if (c[`tab:${tabId}`]) loadState();
  if (c.jobs) loadJobs();
});

// Read <video> elements, the poster image and the title from the page (all frames).
function scanPage() {
  const media = [];
  const add = (src, tag, type, el) => {
    if (!src || !/^https?:/.test(src)) return;
    media.push({ src, tag, type: type || '', width: el?.videoWidth || 0, height: el?.videoHeight || 0, duration: el && isFinite(el.duration) ? el.duration : 0 });
  };
  for (const el of document.querySelectorAll('video, audio')) {
    const tag = el.tagName.toLowerCase();
    add(el.currentSrc, tag, '', el);
    if (el.src !== el.currentSrc) add(el.src, tag, '', el);
    for (const s of el.querySelectorAll('source')) add(s.src, tag, s.type, el);
  }
  const meta = n => document.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.content || '';
  for (const n of ['og:video', 'og:video:url', 'og:video:secure_url', 'twitter:player:stream']) {
    const v = meta(n);
    if (v) { try { add(new URL(v, location.href).href, 'meta', meta('og:video:type')); } catch {} }
  }
  const poster = [...document.querySelectorAll('video[poster]')].map(v => v.poster).find(p => /^https?:/.test(p)) || '';
  const top = window === window.top;
  let thumb = top ? meta('og:image') || meta('twitter:image') || poster : poster;
  try { if (thumb) thumb = new URL(thumb, location.href).href; } catch { thumb = ''; }
  return { media, top, title: top ? (meta('og:title') || document.title || '').trim() : '', thumb: /^https?:/.test(thumb) ? thumb : '' };
}

async function init() {
  const url = tab?.url || '';
  if (!/^https?:/.test(url)) {
    notice('SaveVideo finds videos on web pages. Open a page with a video, play it, and click SaveVideo again.');
    return;
  }
  if (isBlockedHost(hostOf(url))) {
    notice('YouTube videos can’t be saved with SaveVideo: store rules don’t allow it, and YouTube streams videos in small pieces that don’t make a file.');
    return;
  }
  // Firefox and Safari let people withhold site access: ask for it.
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => true);
  if (!granted) {
    notice(`To find videos, SaveVideo needs to see the media requests websites make. ${BROWSER_NAME} asks you to allow this.`, 'Allow access', async () => {
      const ok = await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
      if (ok) { $('notice').hidden = true; notice('Access allowed. Reload the page and play the video.'); }
    });
  }
  await loadState();
  try {
    const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: scanPage });
    const scan = { media: [], title: '', thumb: '' };
    for (const r of res || []) {
      if (!r?.result) continue;
      scan.media.push(...r.result.media);
      if (r.result.top) { scan.title = r.result.title; scan.thumb = r.result.thumb || scan.thumb; }
      else if (!scan.thumb && r.result.thumb) scan.thumb = r.result.thumb;
    }
    await send({ type: 'dom-scan', tabId, scan });
    await loadState();
  } catch { /* pages extensions can't script (store, PDFs): network detection still works */ }
}

await loadJobs();
await init();
$('empty').hidden = state.items.some(i => !i.hidden) || !$('notice').hidden;
