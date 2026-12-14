import { hydrateIcons, initPageChrome, toast, icon } from './icons.js';
import { listRecordings as listAll, deleteRecording, getMedia, getRecording, putRecording } from '../lib/db.js';
import { SPLIT_INCOGNITO, IN_PRIVATE, CAN_MP4 } from '../lib/platform.js';
import { formatDateTime, formatDuration, formatBytes, uid } from '../lib/util.js';
import { renderVideo } from '../lib/render.js';
import { getSettings } from '../lib/settings.js';

hydrateIcons();
initPageChrome();
const $ = id => document.getElementById(id);
// Firefox/Safari share one database between regular and private windows: show each only its own.
const listRecordings = async () => (await listAll()).filter(r => r.state !== 'recording' && (SPLIT_INCOGNITO || !!r.private === IN_PRIVATE));
let all = await listRecordings();
const selected = []; // in selection order (Join uses it)
const thumbs = new Map();

const sc = (await chrome.commands.getAll()).find(c => c.name === 'toggle-recording')?.shortcut;
if (sc) $('emptyHint').innerHTML = `Click the RecordScreen button in the toolbar, or press <span class="kbd">${sc}</span> to record the current tab.`;

const visible = () => {
  const q = $('q').value.trim().toLowerCase();
  return all.filter(r => !q || (r.title || '').toLowerCase().includes(q) || (r.url || '').toLowerCase().includes(q));
};
function toggle(id) { const i = selected.indexOf(id); i >= 0 ? selected.splice(i, 1) : selected.push(id); render(); }

function render() {
  const items = visible();
  const grid = $('grid');
  const focusedId = document.activeElement?.closest?.('.cap')?.dataset.id;
  grid.replaceChildren();
  grid.classList.toggle('selecting', selected.length > 0);
  $('empty').hidden = all.length > 0;
  $('noMatch').hidden = !all.length || items.length > 0;
  $('summary').parentElement.hidden = !all.length;
  const total = all.reduce((n, r) => n + (r.size || 0), 0);
  $('summary').textContent = `${all.length} recording${all.length === 1 ? '' : 's'} · ${formatBytes(total)} · stored privately in this browser`;
  $('selbar').hidden = !selected.length;
  document.querySelector('.tb-main').hidden = !!selected.length;
  $('selCount').textContent = `${selected.length} selected`;
  $('join').disabled = selected.length < 2;
  for (const r of items) {
    const card = document.createElement('div');
    card.className = 'cap' + (selected.includes(r.id) ? ' sel' : '');
    card.dataset.id = r.id; card.tabIndex = 0; card.setAttribute('role', 'link');
    const title = r.title || 'Recording';
    card.setAttribute('aria-label', `${title}, ${formatDuration(r.duration)}`);
    card.innerHTML = `<div class="thumb"><span class="ph">${icon(r.source === 'camera' ? 'camera' : 'library')}</span><span class="dur"></span></div><input type="checkbox" class="check">
      <div class="info"><div class="t"></div><div class="u"></div><div class="d"><span class="when"></span><span class="sz"></span></div></div>`;
    if (r.thumb) {
      if (!thumbs.has(r.id)) thumbs.set(r.id, URL.createObjectURL(r.thumb));
      const img = document.createElement('img'); img.alt = ''; img.src = thumbs.get(r.id);
      card.querySelector('.ph').replaceWith(img);
    }
    if (r.duration) card.querySelector('.dur').textContent = formatDuration(r.duration); else card.querySelector('.dur').remove();
    if (r.edits) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'Edited'; card.querySelector('.thumb').appendChild(b); }
    if (r.recovered) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'Recovered'; card.querySelector('.thumb').appendChild(b); }
    const order = selected.indexOf(r.id);
    if (selected.length > 1 && order >= 0) { const o = document.createElement('span'); o.className = 'order'; o.textContent = order + 1; card.appendChild(o); }
    const check = card.querySelector('.check');
    check.checked = order >= 0; check.setAttribute('aria-label', `Select ${title}`);
    card.querySelector('.t').textContent = title;
    card.querySelector('.u').textContent = { tab: r.url || 'Tab recording', screen: 'Screen recording', camera: 'Camera recording' }[r.source] || '';
    card.querySelector('.when').textContent = formatDateTime(r.createdAt);
    card.querySelector('.sz').textContent = formatBytes(r.size);
    card.onclick = e => {
      if (e.target.closest('.check') || selected.length || e.metaKey || e.ctrlKey || e.shiftKey) return toggle(r.id);
      location.href = `editor.html?id=${r.id}`;
    };
    card.onkeydown = e => {
      if (e.target !== card) return;
      if (e.key === 'Enter') { e.preventDefault(); card.click(); } else if (e.key === ' ') { e.preventDefault(); toggle(r.id); }
    };
    grid.appendChild(card);
  }
  if (focusedId) grid.querySelector(`.cap[data-id="${CSS.escape(focusedId)}"]`)?.focus();
}
$('q').oninput = render;
$('selCancel').onclick = () => { selected.length = 0; render(); };
$('selAll').onclick = () => { for (const r of visible()) if (!selected.includes(r.id)) selected.push(r.id); render(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && selected.length) { selected.length = 0; render(); } });
$('delSel').onclick = async () => {
  const n = selected.length;
  if (!confirm(`Delete ${n} recording${n === 1 ? '' : 's'}? This cannot be undone.`)) return;
  for (const id of selected) await deleteRecording(id);
  toast(`Deleted ${n} recording${n === 1 ? '' : 's'}`);
  selected.length = 0; all = await listRecordings(); render();
};

// Join: plays the selected recordings (with their edits) one after another into a new video.
$('join').onclick = async () => {
  if (selected.length < 2) return;
  const recs = await Promise.all(selected.map(getRecording));
  const parts = [];
  for (const r of recs) parts.push({ blob: await getMedia(r.id), edits: r.edits });
  const ctrl = new AbortController();
  const t = toast('Joining…', 0);
  const cancel = document.createElement('button'); cancel.className = 'btn ghost'; cancel.textContent = 'Cancel';
  cancel.style.cssText = 'color: inherit; height: 28px; pointer-events: auto;'; cancel.onclick = () => ctrl.abort();
  t.el.appendChild(cancel);
  $('join').disabled = true;
  try {
    const s = await getSettings();
    const format = (s.format === 'webm' || !CAN_MP4) ? 'webm' : 'mp4';
    const out = await renderVideo(parts, { format, signal: ctrl.signal, onProgress: p => t.progress(p, `Joining… ${Math.round(p * 100)}%`) });
    const id = uid();
    await putRecording({
      id, title: `Joined: ${recs.map(r => r.title).join(' + ')}`.slice(0, 120), url: '', createdAt: Date.now(),
      duration: out.duration, width: out.width, height: out.height, mime: out.blob.type, size: out.blob.size,
      source: recs[0].source, thumb: recs[0].thumb || null, edits: null, state: 'done',
      ...(IN_PRIVATE && !SPLIT_INCOGNITO ? { private: true } : {}),
    }, out.blob);
    cancel.remove(); t.done('Joined');
    location.href = `editor.html?id=${id}`;
  } catch (e) {
    cancel.remove(); t.done(e.name === 'AbortError' ? 'Cancelled' : `Couldn’t join: ${e.message || e}`, 3500);
    $('join').disabled = false;
  }
};
render();
