// The library: documents replayed before (IndexedDB, this device only).
import { hydrateIcons, initPageChrome, icon, esc, fmtNum, fmtDuration, fmtDate, fmtTime } from './icons.js';
import { listDocs, deleteDoc, clearDocs } from '../lib/db.js';
import { getSettings } from '../lib/settings.js';
import { IN_PRIVATE } from '../lib/platform.js';

hydrateIcons();
initPageChrome();
const $ = id => document.getElementById(id);
const settings = await getSettings();
const cmd = (await chrome.commands?.getAll?.().catch(() => []) || []).find(c => c.name === 'replay-doc');
if (cmd?.shortcut) $('kbd').textContent = ` or press ${cmd.shortcut}`;

let docs = [];
async function refresh() {
  docs = await listDocs().catch(() => []);
  render();
}

function render() {
  const q = $('q').value.trim().toLowerCase();
  const shown = docs.filter(d => !q || `${d.title} ${(d.authors || []).join(' ')}`.toLowerCase().includes(q));
  $('empty').hidden = docs.length > 0;
  $('noMatch').hidden = !docs.length || shown.length > 0;
  const groups = new Map();
  for (const d of shown) {
    const k = fmtDate(d.openedAt);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  $('list').innerHTML = [...groups].map(([day, items]) => `<section class="day"><h2>${esc(day)}</h2><div class="card">${items.map(row).join('')}</div></section>`).join('');
  for (const b of $('list').querySelectorAll('[data-del]')) b.addEventListener('click', async () => {
    const d = docs.find(x => x.key === b.dataset.del);
    if (!confirm(`Remove “${d.title || 'Untitled'}” from the library?\n\nThe document itself isn’t touched; only the copy of its history kept by ReplayDocs is removed.`)) return;
    await deleteDoc(d.key);
    refresh();
  });
  const foot = $('foot');
  foot.innerHTML = IN_PRIVATE ? `Documents replayed in private windows aren’t kept.`
    : !settings.keepLibrary ? `Keeping documents is turned off in <a href="options.html">Settings</a>.`
    : docs.length ? `Kept on this device only. <button class="btn ghost" id="clearAll">Remove all</button>` : '';
  $('clearAll')?.addEventListener('click', async () => {
    if (!confirm(`Remove all ${docs.length} documents from the library?\n\nThe documents themselves aren’t touched.`)) return;
    await clearDocs();
    refresh();
  });
}

function row(d) {
  const href = `replay.html?doc=${encodeURIComponent(d.key)}`;
  const parts = [
    `${fmtNum(d.words || 0)} words`,
    `${fmtDuration(d.active || 0)} editing`,
    `${fmtNum(d.sessions || 0)} session${d.sessions === 1 ? '' : 's'}`,
  ];
  if (d.pastedShare >= 0.005) parts.push(`<span class="tag">${Math.round(d.pastedShare * 100)}% pasted</span>`);
  const who = (d.authors || []).slice(0, 3).map(esc).join(', ') + ((d.authors || []).length > 3 ? ` +${d.authors.length - 3}` : '');
  return `<div class="doc-row">
    <span class="kind">${icon(d.kind === 'presentation' ? 'slides' : 'doc')}</span>
    <div class="body"><a class="t" href="${href}">${esc(d.title || 'Untitled document')}</a>
      <div class="m">${parts.join(' · ')}${who ? ` · ${who}` : ''}</div>
      <div class="m">Last edit ${esc(fmtDate(d.lastEdit))}, ${fmtTime(d.lastEdit)}</div></div>
    <span class="when" title="Replayed">${fmtTime(d.openedAt)}</span>
    <a class="btn icon" href="${esc(d.url)}" target="_blank" rel="noopener" title="Open in Google ${d.kind === 'presentation' ? 'Slides' : 'Docs'}" aria-label="Open in Google ${d.kind === 'presentation' ? 'Slides' : 'Docs'}">${icon('external')}</a>
    <button class="btn icon" data-del="${esc(d.key)}" title="Remove from library" aria-label="Remove from library">${icon('trash')}</button>
  </div>`;
}

$('q').addEventListener('input', render);
document.title = `Library · ReplayDocs`;
refresh();
