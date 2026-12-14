// The replay page: reads a document's revision log (from its tab or the library), analyses it,
// and plays it back edit by edit next to the analysis.
import { hydrateIcons, icon, toast, esc, fmtNum, fmtDuration, fmtDate, fmtTime, fmtDateTime } from './icons.js';
import { getSettings, setSettings } from '../lib/settings.js';
import { IN_PRIVATE } from '../lib/platform.js';
import { createLog, appendChangelog, addUsers, packLog, unpackLog, parseGoogleJSON, K_INSERT, K_DELETE } from '../lib/changelog.js';
import { analyze, Replayer, displayText, SRC_TYPED, SRC_PASTE, SRC_MOVED } from '../lib/engine.js';
import { pageInfo, pageGet, mainToken, tilesPath, loadPath } from '../lib/reader.js';
import { docKey, getDoc, saveDoc } from '../lib/db.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const tabId = params.has('tab') ? +params.get('tab') : null;
let settings = await getSettings();

const BATCH = 2500;             // revisions per …/revisions/load request
const FALLBACK_COLORS = ['#1a73e8', '#d93025', '#188038', '#e37400', '#9334e6', '#007b83', '#b3125f', '#5f6368'];

const S = {
  info: null, key: null, log: null, a: null, rp: null,
  pos: 0, tab: 0, playing: false, vt: 0, focus: null, private: IN_PRIVATE, fromTab: tabId != null,
  evFilter: new Set(['paste', 'move', 'delete']),
};
globalThis.rdState = S; // read by the tests

// ================================================================ loading
function setLoad(msg, p, sub = '') {
  $('loadMsg').textContent = msg;
  const bar = $('loadBar').parentElement;
  bar.classList.toggle('indeterminate', p == null);
  if (p != null) $('loadBar').style.width = `${Math.round(p * 100)}%`;
  $('loadSub').textContent = sub;
}

function fail(title, text) {
  $('loading').hidden = true;
  $('app').hidden = true;
  $('errorBox').hidden = false;
  $('errTitle').textContent = title;
  $('errText').textContent = text;
  document.title = 'ReplayDocs';
  $('docTitle').textContent = '';
}
$('errLibrary').addEventListener('click', () => { location.href = 'library.html'; });

async function inTab(func, args = [], world) {
  const opts = { target: { tabId }, func, args };
  if (world) opts.world = world;
  const [r] = await chrome.scripting.executeScript(opts);
  return r?.result;
}

class ReadError extends Error {
  constructor(title, text) { super(title); this.title = title; this.text = text; }
}

async function getJSON(path, what) {
  const r = await inTab(pageGet, [path]);
  if (!r || r.status === 0) throw new ReadError('Couldn’t reach Google Docs', `Check your connection and try again.${r?.error ? ` (${r.error})` : ''}`);
  if (r.status === 401 || r.status === 403 || r.status === 404) {
    throw new ReadError('Version history isn’t available for this document',
      'Google only shows a document’s version history to people who can edit it. Ask the owner for edit access (or to share a copy), then try again.');
  }
  if (r.status === 429) throw new ReadError('Google Docs asked to slow down', 'Wait a minute, then click Update.');
  if (r.status !== 200 || !/^\)\]\}'/.test(r.text)) {
    if (/<html/i.test(r.text || '')) throw new ReadError('Google Docs didn’t return the version history', 'You may be signed out, or signed in with a different account in this tab. Reload the document, then click ReplayDocs again.');
    throw new ReadError('Google Docs didn’t return the version history', `It answered ${r.status} for the ${what}. Reload the document and try again.`);
  }
  return parseGoogleJSON(r.text);
}

async function readFromTab() {
  setLoad('Reading the document’s version history…', null);
  let token = '';
  try { token = await inTab(mainToken, [], 'MAIN'); } catch { /* world: MAIN unsupported; read from the page source */ }
  let info;
  try { info = await inTab(pageInfo, [token || '']); } catch (e) {
    if (/permission|cannot access|missing host/i.test(String(e?.message))) throw new ReadError('Click the ReplayDocs button on the document', 'ReplayDocs can only read a document after you click its toolbar button (or press its shortcut) on that document’s tab.');
    throw new ReadError('Open the document again', 'This tab was closed or moved to another page. Go back to the document and click the ReplayDocs button.');
  }
  if (!info || info.error) throw new ReadError('This isn’t a Google Doc or Slides deck', 'Open a document in Google Docs or Google Slides, then click the ReplayDocs button.');
  S.info = info;
  S.key = docKey(info);
  showTitle(info.title, info.kind, info.url);

  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.incognito) S.private = true;

  // Start from the library copy, if any, and download only what's new.
  let cached = null;
  if (!S.private && settings.keepLibrary) cached = await getDoc(S.key).catch(() => null);
  const log = cached ? unpackLog(cached.log) : createLog();

  const tiles = await getJSON(tilesPath(info), 'list of revisions');
  addUsers(log, tiles.userMap);
  const last = Math.max(0, ...(tiles.tileInfo || []).map(t => t.end || 0));
  if (!last) throw new ReadError('This document has no version history yet', 'Type something in it, wait a few seconds, then try again.');

  // Name the tabs we know of (multi-tab documents).
  for (const t of info.tabs || []) {
    const known = log.tabs.find(x => x.id === t.id);
    if (known) known.name = t.name; else log.tabs.push({ id: t.id, name: t.name });
  }

  let start = log.lastRev + 1, size = BATCH;
  const first = start;
  while (start <= last) {
    const end = Math.min(last, start + size - 1);
    const done = (start - first) / Math.max(1, last - first + 1);
    setLoad(cached ? 'Downloading new edits…' : 'Downloading every edit…', done, `${fmtNum(start - 1)} of ${fmtNum(last)} revisions`);
    let data;
    try { data = await getJSON(loadPath(info, start, end), 'edits'); }
    catch (e) {
      // Very large batches can be refused; retry smaller before giving up.
      if (size > 100 && e instanceof ReadError && !/edit access/.test(e.text)) { size = Math.floor(size / 4); continue; }
      throw e;
    }
    appendChangelog(log, data);
    log.lastRev = Math.max(log.lastRev, end);
    start = end + 1;
  }
  setLoad('Analysing…', 1, `${fmtNum(last)} revisions`);
  S.log = log;
  S.title = info.title;
  S.url = info.url;
}

async function readFromLibrary(key) {
  const rec = await getDoc(key).catch(() => null);
  if (!rec) throw new ReadError('This document isn’t in your library anymore', 'Open it in Google Docs and click the ReplayDocs button to analyse it again.');
  S.key = key;
  S.log = unpackLog(rec.log);
  S.title = rec.title; S.url = rec.url;
  S.info = { kind: rec.kind, id: rec.id, base: rec.base, title: rec.title, url: rec.url };
  showTitle(rec.title, rec.kind, rec.url);
}

function showTitle(title, kind, url) {
  $('docTitle').textContent = title || 'Untitled document';
  document.title = `${title || 'Untitled'} · ReplayDocs`;
  $('kindIcon').innerHTML = icon(kind === 'presentation' ? 'slides' : 'doc');
  if (url) { $('openDoc').href = url; $('openDoc').hidden = false; }
}

async function saveToLibrary() {
  if (S.private || !settings.keepLibrary || !S.info?.id) return;
  const sm = S.a.summary;
  await saveDoc({
    key: S.key, kind: S.info.kind, id: S.info.id, base: S.info.base, url: S.url, title: S.title,
    openedAt: Date.now(), lastEdit: sm.end, firstEdit: sm.start,
    words: sm.words, edits: sm.edits, active: sm.active, sessions: sm.sessions,
    pastedShare: share(sm.finalBySrc).pasted,
    authors: S.a.contributors.map(c => c.name),
    log: packLog(S.log),
  }).catch(e => console.warn('library save failed', e));
}

async function load() {
  $('errorBox').hidden = true;
  $('loading').hidden = false;
  try {
    if (S.fromTab) await readFromTab();
    else if (params.has('doc')) await readFromLibrary(params.get('doc'));
    else throw new ReadError('Nothing to replay', 'Open a document in Google Docs and click the ReplayDocs button.');
  } catch (e) {
    if (e instanceof ReadError) return fail(e.title, e.text);
    console.error(e);
    return fail('Something went wrong', String(e?.message || e));
  }
  await new Promise(r => setTimeout(r, 0));
  runAnalysis();
  await saveToLibrary();
  $('loading').hidden = true;
  $('app').hidden = false;
  $('updateBtn').hidden = !S.fromTab;
  $('reportBtn').hidden = false;
  $('moreBtn').hidden = false;
  layoutTrack();
  // Open at the end: the finished document, ready to replay from the start.
  seek(S.log.n, { scroll: false });
  if (!S.log.n) $('paper').innerHTML = '<p class="empty-doc">No text edits were found in this document’s history.</p>';
}

function runAnalysis() {
  S.a = analyze(S.log, { pasteChars: settings.pasteChars, sessionGapMin: settings.sessionGapMin, activeGapMin: settings.activeGapMin });
  S.rp = new Replayer(S.log, S.a);
  renderSide();
  renderTabs();
  if (!$('app').hidden) layoutTrack();
}

// ================================================================ helpers
function share(bySrc) {
  const tot = bySrc[0] + bySrc[1] + bySrc[2];
  if (!tot) return { typed: 0, pasted: 0, moved: 0 };
  return { typed: bySrc[0] / tot, pasted: bySrc[1] / tot, moved: bySrc[2] / tot };
}
const pct = x => `${Math.round(x * 100)}%`;
function userColor(u) {
  const c = S.log.users[u]?.color;
  return /^#[0-9a-f]{3,8}$/i.test(c || '') ? c : FALLBACK_COLORS[u % FALLBACK_COLORS.length];
}
const userName = u => S.log.users[u]?.name || 'Unknown';
const tabName = i => S.log.tabs[i]?.name || `Tab ${i + 1}`;
const snippet = (s, n = 160) => { const d = displayText(s).replace(/\s+/g, ' ').trim(); return d.length > n ? d.slice(0, n) + '…' : d; };

// ================================================================ side panel
function renderSide() {
  const sm = S.a.summary;
  const sh = share(sm.finalBySrc);
  const stat = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
  $('stats').innerHTML = [
    stat(fmtDuration(sm.active), 'Editing time'),
    stat(fmtNum(sm.sessions), sm.days > 1 ? `Sessions over ${sm.days} days` : (sm.sessions === 1 ? 'Session' : 'Sessions')),
    stat(fmtNum(sm.words), 'Words'),
    stat(fmtNum(sm.chars), 'Characters'),
    stat(fmtNum(sm.edits), 'Edits'),
    stat(fmtNum(sm.pastes), sm.pastes === 1 ? 'Paste' : 'Pastes'),
  ].join('');
  const tot = sm.finalBySrc[0] + sm.finalBySrc[1] + sm.finalBySrc[2];
  $('originBar').innerHTML = tot ? `<i class="typed" style="width:${sh.typed * 100}%"></i><i class="pasted" style="width:${sh.pasted * 100}%"></i><i class="moved" style="width:${sh.moved * 100}%"></i>` : '';
  $('originKey').innerHTML = tot
    ? `<span><i style="background:var(--accent)"></i>Typed ${pct(sh.typed)}</span><span><i style="background:var(--paste-mark)"></i>Pasted ${pct(sh.pasted)}</span>${sh.moved ? `<span><i style="background:var(--move-mark)"></i>Moved within the document ${pct(sh.moved)}</span>` : ''}<span class="muted">of the final text</span>`
    : '<span>The document is empty.</span>';
  $('summary').title = `First edit ${fmtDateTime(sm.start)} · last edit ${fmtDateTime(sm.end)}`;

  // Flags
  const flags = S.a.flags;
  $('flagCount').textContent = flags.length ? flags.length : '';
  $('flags').innerHTML = flags.length
    ? `<div class="list">${flags.map((f, j) => `<button class="row-btn" data-flag="${j}"><span class="ic flag">${icon('flag')}</span><span class="body"><span class="t">${esc(f.title)}</span><span class="m">${esc(fmtDateTime(f.t))}</span><span class="q full">${esc(f.detail)}</span></span></button>`).join('')}</div>`
    : '<p class="empty-line">Nothing unusual: the document was written and revised gradually.</p>';
  for (const b of $('flags').querySelectorAll('[data-flag]')) b.addEventListener('click', () => { const f = flags[+b.dataset.flag]; seek(f.i + 1, { follow: true }); });

  renderEvents();

  // Sessions
  const ss = S.a.sessions;
  $('sessionCount').textContent = ss.length;
  $('sessions').innerHTML = listWithMore(ss.map((s, j) => {
    const wpm = s.active >= 60e3 && s.typed >= 50 ? ` · ${Math.round(s.typed / 5 / (s.active / 60e3))} wpm` : '';
    const sameDay = fmtDate(s.start) === fmtDate(s.end);
    return `<button class="row-btn" data-session="${j}"><span class="body"><span class="t">${esc(fmtDate(s.start))}</span><span class="m">${fmtTime(s.start)} – ${sameDay ? '' : esc(fmtDate(s.end)) + ' '}${fmtTime(s.end)} · ${fmtDuration(s.active)} editing</span><span class="m">+${fmtNum(s.typed)} typed${s.pasted ? ` · +${fmtNum(s.pasted)} pasted` : ''}${s.deleted ? ` · −${fmtNum(s.deleted)} deleted` : ''}${wpm}${s.users.length > 1 ? ` · ${s.users.length} people` : ''}</span></span></button>`;
  }), 8);
  bindMore($('sessions'));
  for (const b of $('sessions').querySelectorAll('[data-session]')) b.addEventListener('click', () => seek(ss[+b.dataset.session].from + 1, { follow: true }));

  // Contributors
  $('people').innerHTML = S.a.contributors.map(c => {
    const col = userColor(c.u);
    const initial = esc((c.name || '?').trim()[0]?.toUpperCase() || '?');
    return `<div class="person"><span class="av" style="background:${col}">${initial}</span><span class="body"><span>${esc(c.name)}</span>
      <div class="m">${pct(c.share)} of the final text · ${fmtDuration(c.active)} editing</div>
      <div class="m">${[`+${fmtNum(c.typed)} typed`, c.pasted && `+${fmtNum(c.pasted)} pasted`, c.deleted && `−${fmtNum(c.deleted)} deleted`].filter(Boolean).join(' · ')}</div>
      <div class="bar"><i style="width:${c.share * 100}%;background:${col}"></i></div></span></div>`;
  }).join('') || '<p class="empty-line">No edits.</p>';

  // Tabs
  const tabs = S.a.tabs;
  $('tabsSec').hidden = tabs.length < 2 || S.log.kind === 'presentation';
  $('tabList').innerHTML = tabs.map((t, j) => {
    const sh2 = share(t.bySrc);
    return `<button class="row-btn" data-tabrow="${j}"><span class="body"><span class="t">${esc(t.name || `Tab ${j + 1}`)}</span><span class="m">${fmtNum(t.words)} words · ${fmtNum(t.ops)} edits · typed ${pct(sh2.typed)} · pasted ${pct(sh2.pasted)}</span></span></button>`;
  }).join('');
  for (const b of $('tabList').querySelectorAll('[data-tabrow]')) b.addEventListener('click', () => { S.tab = S.log.tabs.findIndex(x => x.id === tabs[+b.dataset.tabrow].id); renderTabs(); render(true); });
}

function listWithMore(items, n) {
  if (items.length <= n) return items.join('');
  return items.slice(0, n).join('') + `<div class="hidden-rows" hidden>${items.slice(n).join('')}</div><button class="btn ghost more">Show all ${items.length}</button>`;
}
function bindMore(root) {
  root.querySelector('.more')?.addEventListener('click', e => {
    const h = root.querySelector('.hidden-rows');
    h.replaceWith(...h.childNodes); e.currentTarget.remove();
  });
}

function filteredEvents() {
  return S.a.events.filter(e => S.evFilter.has(e.type));
}
function renderEvents() {
  const all = S.a.events;
  const evs = filteredEvents();
  $('eventCount').textContent = all.length ? all.length : '';
  const label = { paste: 'Pasted', move: 'Moved', delete: 'Deleted' };
  const ic = { paste: 'paste', move: 'move', delete: 'cut' };
  $('events').innerHTML = evs.length ? listWithMore(evs.map(e => {
    const where = S.a.tabs.length > 1 ? ` · ${esc(tabName(e.tab))}` : '';
    return `<button class="row-btn" data-ev="${e.i}"><span class="ic ${e.type}">${icon(ic[e.type])}</span><span class="body"><span class="t">${label[e.type]} ${fmtNum(e.len)} characters</span><span class="m">${esc(fmtDateTime(e.t))} · ${esc(userName(e.u))}${where}</span><span class="q${e.type === 'delete' ? ' strike' : ''}">${esc(snippet(e.text))}</span></span></button>`;
  }), 12) : `<p class="empty-line">${all.length ? 'Nothing matches these filters.' : `No pastes (${settings.pasteChars}+ characters at once) or large deletions.`}</p>`;
  bindMore($('events'));
}
$('events').addEventListener('click', ev => {
  const b = ev.target.closest('[data-ev]');
  if (!b) return;
  jumpToEvent(S.a.events.find(e => e.i === +b.dataset.ev));
});
$('eventFilter').addEventListener('click', ev => {
  const b = ev.target.closest('[data-f]');
  if (!b) return;
  const on = !b.classList.contains('on');
  b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
  if (on) S.evFilter.add(b.dataset.f); else S.evFilter.delete(b.dataset.f);
  renderEvents();
});

function jumpToEvent(e) {
  if (!e) return;
  pause();
  if (e.type === 'delete') {
    // Show the text just before it was deleted, marked.
    seek(e.i, { follow: false, tab: e.tab });
    S.focus = { tab: e.tab, from: S.log.at[e.i], to: S.log.at[e.i] + S.log.len[e.i], kind: 'del' };
  } else {
    seek(e.i + 1, { follow: false, tab: e.tab });
  }
  render(true);
}

function renderTabs() {
  if (S.log.kind === 'presentation') { $('tabsBar').hidden = true; return; }
  const used = S.a.tabs.map(t => S.log.tabs.findIndex(x => x.id === t.id));
  $('tabsBar').hidden = used.length < 2;
  if (used.length < 2) { S.tab = used[0] ?? 0; return; }
  if (!used.includes(S.tab)) S.tab = used[0];
  $('tabSeg').innerHTML = used.map(i => `<button role="tab" data-tab="${i}" class="${i === S.tab ? 'on' : ''}" aria-selected="${i === S.tab}">${esc(tabName(i))}</button>`).join('');
  for (const b of $('tabSeg').querySelectorAll('[data-tab]')) b.addEventListener('click', () => { S.tab = +b.dataset.tab; renderTabs(); render(true); });
}

// ================================================================ document view
function attrClass(buf, c) {
  if (settings.colorBy === 'source') { const s = buf.src[c]; return s === SRC_PASTE ? 's1' : s === SRC_MOVED ? 's2' : ''; }
  if (settings.colorBy === 'author') return `a${buf.author[c]}`;
  return '';
}

// HTML for one text buffer: runs of the colour classes, the highlighted range and the caret.
function richText(buf, hl) {
  const text = buf.text;
  const { from: hFrom = -1, to: hTo = -1, caret = -1, del = false, kind: hKind = 'just' } = hl || {};
  let html = '';
  let runStart = 0, runCls = null;
  const flush = end => {
    if (end <= runStart) return;
    const t = esc(displayText(text.slice(runStart, end)));
    html += runCls ? `<span class="${runCls}">${t}</span>` : t;
  };
  const caretHTML = `<span class="caret${del ? ' del' : ''}" id="caret"></span>`;
  const colored = settings.colorBy !== 'none';
  const to = Math.min(text.length, hTo);
  for (let c = 0; c <= text.length; c++) {
    if (c === caret || c === text.length) {
      flush(c); runStart = c;
      if (c === caret) html += caretHTML;
      if (c === text.length) break;
    }
    let cls = colored ? attrClass(buf, c) : '';
    if (c >= hFrom && c < to) cls = cls ? `${cls} ${hKind}` : hKind;
    if (cls !== runCls) { flush(c); runStart = c; runCls = cls; }
  }
  return html;
}

// What to highlight in buffer `tab`: the edit just applied, or a focused range (a deletion
// picked in the list).
function highlightFor(tab, len) {
  const log = S.log;
  if (S.focus) return S.focus.tab === tab ? { from: S.focus.from, to: S.focus.to, caret: S.focus.from, del: S.focus.kind === 'del', kind: S.focus.kind === 'del' ? 'delr' : 'just' } : null;
  if (S.pos > 0 && log.tab[S.pos - 1] === tab) {
    const i = S.pos - 1;
    if (log.k[i] === K_INSERT) { const from = Math.min(len, log.at[i]); const to = Math.min(len, from + log.len[i]); return { from, to, caret: to }; }
    if (log.k[i] === K_DELETE) return { caret: Math.min(len, log.at[i]), del: true };
  }
  return null;
}

function render(scroll) {
  const paper = $('paper');
  if (S.log.kind === 'presentation') paper.innerHTML = slidesHTML();
  else {
    const buf = S.rp.buf(S.tab);
    paper.innerHTML = buf.text.length || S.pos > 0 ? richText(buf, highlightFor(S.tab, buf.text.length))
      : '<span class="caret" id="caret"></span><span class="empty-doc">The document starts empty. Press play.</span>';
  }
  if (settings.colorBy === 'author') {
    for (const el of paper.querySelectorAll('span[class^="a"]')) {
      const u = +el.className.match(/^a(\d+)/)[1];
      el.classList.add('au'); el.style.setProperty('--c', userColor(u));
    }
  }
  if (scroll) scrollToCaret();
  renderNow();
}

// Google Slides: every slide's text boxes, then its speaker notes.
function slidesHTML() {
  const log = S.log;
  const slides = (log.pages || []).filter(p => p.type === 0).sort((a, b) => a.order - b.order);
  const shapesOf = pid => log.tabs.map((t, i) => ({ t, i })).filter(x => x.t.page === pid);
  let html = '';
  slides.forEach((p, n) => {
    const boxes = shapesOf(p.id).map(x => box(x.i)).filter(Boolean).join('');
    const notes = shapesOf(`${p.id}:notes`).map(x => box(x.i)).filter(Boolean).join('');
    html += `<section class="slide"><h3>Slide ${n + 1}</h3>${boxes || '<p class="empty-doc">No text on this slide yet.</p>'}${notes ? `<div class="notes"><h4>Speaker notes</h4>${notes}</div>` : ''}</section>`;
  });
  return html || '<p class="empty-doc">No slides yet. Press play.</p>';
  function box(i) {
    const buf = S.rp.buf(i);
    const hl = highlightFor(i, buf.text.length);
    if (!hl && !displayText(buf.text).trim()) return '';
    return `<div class="tbox">${richText(buf, hl)}</div>`;
  }
}

function scrollToCaret() {
  const caret = $('caret');
  const box = $('paperScroll');
  if (!caret) return;
  const r = caret.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (r.top < b.top + 40 || r.bottom > b.bottom - 40) box.scrollTop += r.top - b.top - box.clientHeight / 3;
}

function renderNow() {
  const n = S.log.n;
  const i = Math.max(0, S.pos - 1);
  if (!n) { $('nowWho').textContent = ''; $('nowWhen').textContent = ''; return; }
  const u = S.log.u[i];
  $('nowWho').innerHTML = S.pos ? `<span class="dot" style="background:${userColor(u)}"></span>${esc(userName(u))}` : 'Start';
  $('nowWhen').textContent = `${S.pos ? fmtDateTime(S.log.t[i]) : fmtDateTime(S.log.t[0])} · edit ${fmtNum(S.pos)} of ${fmtNum(n)}`;
  const x = n ? S.pos / n : 0;
  $('fill').style.width = `${x * 100}%`;
  $('thumb').style.left = `${x * 100}%`;
  const tr = $('track');
  tr.setAttribute('aria-valuemax', n); tr.setAttribute('aria-valuenow', S.pos);
  tr.setAttribute('aria-valuetext', `Edit ${S.pos} of ${n}, ${S.pos ? fmtDateTime(S.log.t[i]) : 'start'}`);
  for (const b of document.querySelectorAll('.row-btn.cur')) b.classList.remove('cur');
}

// ================================================================ seeking and playback
function seek(pos, { scroll = true, follow = true, tab } = {}) {
  S.focus = null;
  S.pos = Math.max(0, Math.min(S.log.n, Math.round(pos)));
  S.rp.seek(S.pos);
  if (tab != null) S.tab = tab;
  else if (follow && S.pos > 0) followTab();
  render(scroll);
}
function followTab() {
  if (S.log.kind === 'presentation') return;
  const t = S.log.tab[S.pos - 1];
  if (t !== S.tab && S.a.tabs.length > 1) { S.tab = t; renderTabs(); }
}

let raf = 0, lastFrame = 0;
function play() {
  if (!S.log.n) return;
  if (S.pos >= S.log.n) seek(0, { scroll: false });
  S.playing = true;
  S.focus = null;
  S.vt = S.pos > 0 ? S.log.t[S.pos - 1] : S.log.t[0];
  lastFrame = performance.now();
  setPlayIcon();
  raf = requestAnimationFrame(frame);
}
function pause() {
  S.playing = false;
  cancelAnimationFrame(raf);
  setPlayIcon();
}
function setPlayIcon() {
  const b = $('playBtn');
  b.innerHTML = icon(S.playing ? 'pause' : 'play');
  b.title = S.playing ? 'Pause (Space)' : 'Play (Space)';
  b.setAttribute('aria-label', S.playing ? 'Pause' : 'Play');
}
function frame(now) {
  if (!S.playing) return;
  const dt = Math.min(250, now - lastFrame);
  lastFrame = now;
  const speed = settings.speed;
  S.vt += dt * speed;
  const log = S.log;
  if (S.pos < log.n && settings.skipIdle) {
    // Never sit through a pause longer than half a second of screen time.
    const wait = (log.t[S.pos] - S.vt) / speed;
    if (wait > 500) S.vt = log.t[S.pos] - 500 * speed;
  }
  let steps = 0;
  const target = S.pos;
  let to = target;
  while (to < log.n && log.t[to] <= S.vt && steps < 4000) { to++; steps++; }
  if (to !== S.pos) { S.pos = to; S.rp.seek(to); followTab(); render(true); }
  if (S.pos >= log.n) { pause(); return; }
  raf = requestAnimationFrame(frame);
}

$('playBtn').addEventListener('click', () => (S.playing ? pause() : play()));
$('startBtn').addEventListener('click', () => { pause(); seek(0); });
$('endBtn').addEventListener('click', () => { pause(); seek(S.log.n); });

// ---- track: chart, markers, dragging
function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function drawChart() {
  const cv = $('chart');
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  const dpr = devicePixelRatio || 1;
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  const { buckets } = S.a.activity;
  const n = S.log.n || 1;
  // Square-root scale: one big paste shouldn't flatten all the typing around it.
  const sq = Math.sqrt;
  // Scale to the 95th percentile so a single burst doesn't flatten everything else (it's clipped).
  const p95 = arr => { const v = arr.filter(x => x > 0).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * 0.95))] : 1; };
  const max = sq(Math.max(1, p95(buckets.map(b => b.add + b.paste)))), maxD = sq(Math.max(1, p95(buckets.map(b => b.del))));
  const base = Math.round(h * 0.7);
  const typed = cssVar('--accent'), paste = cssVar('--paste-mark'), del = cssVar('--delete-mark');
  for (const b of buckets) {
    const x0 = (b.from / n) * w, x1 = (b.to / n) * w;
    const bw = Math.max(1, x1 - x0 - (x1 - x0 > 3 ? 1 : 0));
    const tot = Math.min(1, sq(b.add + b.paste) / max) * (base - 1);
    const hT = b.add + b.paste ? tot * b.add / (b.add + b.paste) : 0, hP = tot - hT;
    g.globalAlpha = 0.55;
    g.fillStyle = typed; g.fillRect(x0, base - hT, bw, hT);
    g.globalAlpha = 0.9;
    g.fillStyle = paste; g.fillRect(x0, base - hT - hP, bw, hP);
    g.globalAlpha = 0.6;
    const hD = Math.min(1, sq(b.del) / maxD) * (h - base - 1);
    g.fillStyle = del; g.fillRect(x0, base + 1, bw, hD);
  }
  g.globalAlpha = 1;
}

function layoutTrack() {
  drawChart();
  const n = S.log.n || 1;
  // Session boundaries
  $('sessionMarks').innerHTML = S.a.sessions.slice(1).map(s => `<i style="left:${(s.from / n) * 100}%" title="New session: ${esc(fmtDateTime(s.start))}"></i>`).join('');
  // Markers: the biggest pastes/moves/deletions (at most 120) and the flags.
  const evs = [...S.a.events].sort((a, b) => b.len - a.len).slice(0, 120);
  const ic = { paste: 'paste', move: 'move', delete: 'cut' };
  const label = { paste: 'Pasted', move: 'Moved', delete: 'Deleted' };
  $('markers').innerHTML = evs.map(e => `<button class="marker ${e.type}" style="left:${((e.i + 0.5) / n) * 100}%" data-mev="${e.i}" title="${label[e.type]} ${fmtNum(e.len)} characters · ${esc(fmtDateTime(e.t))}" aria-label="${label[e.type]} ${fmtNum(e.len)} characters">${icon(ic[e.type])}</button>`).join('')
    + S.a.flags.map((f, j) => (evs.some(e => Math.abs(e.i - f.i) / n < 0.015) ? '' : `<button class="marker flag" style="left:${((f.i + 0.5) / n) * 100}%" data-mflag="${j}" title="${esc(f.title)}" aria-label="${esc(f.title)}">${icon('flag')}</button>`)).join('');
}
$('markers').addEventListener('pointerdown', e => { if (e.target.closest('.marker')) e.stopPropagation(); });
$('markers').addEventListener('click', e => {
  const m = e.target.closest('.marker');
  if (!m) return;
  if (m.dataset.mev) jumpToEvent(S.a.events.find(x => x.i === +m.dataset.mev));
  else { pause(); const f = S.a.flags[+m.dataset.mflag]; seek(f.i + 1); }
});
let resizeT;
addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => S.a && drawChart(), 100); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => S.a && drawChart());

const track = $('track');
function posFromX(clientX) {
  const r = track.getBoundingClientRect();
  return ((clientX - r.left) / r.width) * S.log.n;
}
track.addEventListener('pointerdown', e => {
  if (!S.log?.n) return;
  const wasPlaying = S.playing;
  pause();
  track.setPointerCapture(e.pointerId);
  seek(posFromX(e.clientX));
  const move = ev => seek(posFromX(ev.clientX));
  const up = () => { track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); if (wasPlaying) play(); };
  track.addEventListener('pointermove', move);
  track.addEventListener('pointerup', up);
});
track.addEventListener('keydown', e => {
  const n = S.log.n, big = Math.max(1, Math.round(n / 20));
  const map = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -big, PageUp: big };
  if (e.key in map) { e.preventDefault(); pause(); seek(S.pos + map[e.key] * (e.shiftKey ? 50 : 1)); }
});
addEventListener('keydown', e => {
  if (e.target.closest('input, select, textarea, [role=menu]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (!S.log || $('app').hidden) return;
  if (e.key === ' ' && e.target === document.body) { e.preventDefault(); S.playing ? pause() : play(); }
  else if (e.key === 'Home') { e.preventDefault(); pause(); seek(0); }
  else if (e.key === 'End') { e.preventDefault(); pause(); seek(S.log.n); }
  else if (e.target === document.body && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); pause(); seek(S.pos + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 50 : 1)); }
});

// ---- speed, skip pauses, colour
$('speed').value = String(settings.speed);
if (!$('speed').value) $('speed').value = '10';
$('speed').addEventListener('change', () => { settings.speed = +$('speed').value; setSettings({ speed: settings.speed }); });
$('skipIdle').checked = settings.skipIdle;
$('skipIdle').addEventListener('change', () => { settings.skipIdle = $('skipIdle').checked; setSettings({ skipIdle: settings.skipIdle }); });
function setColor(mode) {
  settings.colorBy = mode;
  for (const b of $('colorSeg').querySelectorAll('button')) { const on = b.dataset.color === mode; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }
  renderLegend();
  if (S.rp) render(false);
}
$('colorSeg').addEventListener('click', e => { const b = e.target.closest('[data-color]'); if (b) { setColor(b.dataset.color); setSettings({ colorBy: b.dataset.color }); } });
function renderLegend() {
  const L = $('legend');
  if (settings.colorBy === 'source') L.innerHTML = '<span><i style="background:var(--surface)"></i>Typed</span><span><i style="background:var(--paste-bg)"></i>Pasted from outside the document</span><span><i style="background:var(--move-bg)"></i>Moved or copied within the document</span>';
  else if (settings.colorBy === 'author' && S.a) L.innerHTML = S.a.contributors.map(c => `<span><i style="background:${userColor(c.u)}"></i>${esc(c.name)}</span>`).join('');
  else L.innerHTML = '<span><i style="background:var(--just-bg)"></i>Latest edit</span>';
}
setColor(settings.colorBy);

// ================================================================ toolbar: update, report, exports
$('updateBtn').addEventListener('click', async () => {
  pause();
  $('app').hidden = true;
  await load();
});

const menu = $('moreMenu'), moreBtn = $('moreBtn');
function closeMenu() { menu.classList.remove('open'); moreBtn.setAttribute('aria-expanded', 'false'); }
moreBtn.addEventListener('click', e => {
  e.stopPropagation();
  const open = !menu.classList.contains('open');
  menu.classList.toggle('open', open);
  moreBtn.setAttribute('aria-expanded', open);
  if (open) menu.querySelector('.item').focus();
});
document.addEventListener('click', e => { if (!e.target.closest('.menu-wrap')) closeMenu(); });
menu.addEventListener('keydown', e => {
  const items = [...menu.querySelectorAll('.item')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  else if (e.key === 'Escape') { closeMenu(); moreBtn.focus(); }
});
menu.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  closeMenu();
  ({ report: printReport, events: exportEvents, sessions: exportSessions, text: exportText, settings: () => chrome.runtime.openOptionsPage() })[b.dataset.act]();
});
$('reportBtn').addEventListener('click', () => printReport());

function fileBase() {
  return (S.title || 'document').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'document';
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30e3);
  toast(`Saved ${name}`);
}
const csvCell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = rows => '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const iso = t => new Date(t).toISOString();

function exportEvents() {
  const rows = [['time', 'type', 'characters', 'author', 'tab', 'position', 'edit', 'text']];
  for (const e of S.a.events) rows.push([iso(e.t), e.type === 'move' ? 'moved' : e.type === 'paste' ? 'pasted' : 'deleted', e.len, userName(e.u), tabName(e.tab), e.at + 1, e.i + 1, displayText(e.text)]);
  download(`${fileBase()} - pastes and deletions.csv`, csv(rows), 'text/csv');
}
function exportSessions() {
  const rows = [['start', 'end', 'editing minutes', 'typed characters', 'pasted characters', 'deleted characters', 'authors', 'first edit', 'last edit']];
  for (const s of S.a.sessions) rows.push([iso(s.start), iso(s.end), (s.active / 60e3).toFixed(1), s.typed, s.pasted, s.deleted, s.users.map(userName).join('; '), s.from + 1, s.to]);
  download(`${fileBase()} - writing sessions.csv`, csv(rows), 'text/csv');
}
// Plain text of a replay state: the current tab, or every slide (text boxes, then notes).
function plainText(rp, tab) {
  if (S.log.kind !== 'presentation') return displayText(rp.buf(tab).text);
  const slides = (S.log.pages || []).filter(p => p.type === 0).sort((a, b) => a.order - b.order);
  const textOf = pid => S.log.tabs.map((t, i) => (t.page === pid ? displayText(rp.buf(i).text).trim() : '')).filter(Boolean).join('\n\n');
  return slides.map((p, n) => {
    const notes = textOf(`${p.id}:notes`);
    return `Slide ${n + 1}\n\n${textOf(p.id)}${notes ? `\n\nSpeaker notes:\n${notes}` : ''}`;
  }).join('\n\n----\n\n');
}

function exportText() {
  const t = S.pos ? S.log.t[S.pos - 1] : S.log.t[0];
  const stamp = new Date(t).toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
  download(`${fileBase()} - ${stamp}.txt`, plainText(S.rp, S.tab), 'text/plain');
}

function printReport() {
  const sm = S.a.summary, sh = share(sm.finalBySrc);
  const kpi = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
  const end = new Replayer(S.log, S.a).seek(S.log.n);
  const textOf = ti => {
    const b = end.buf(ti);
    let html = '', run = '', cls = -1;
    const flush = () => { if (run) html += cls > 0 ? `<span class="s${cls}">${esc(displayText(run))}</span>` : esc(displayText(run)); run = ''; };
    for (let c = 0; c < b.text.length; c++) { const s = b.src[c]; if (s !== cls) { flush(); cls = s; } run += b.text[c]; }
    flush();
    return html;
  };
  const tabsUsed = S.a.tabs.map(t => S.log.tabs.findIndex(x => x.id === t.id));
  $('report').innerHTML = `
    <h1>${esc(S.title || 'Untitled document')}</h1>
    <p class="meta">Writing report · first edit ${esc(fmtDateTime(sm.start))} · last edit ${esc(fmtDateTime(sm.end))} · generated ${esc(fmtDateTime(Date.now()))}${S.url ? `<br>${esc(S.url)}` : ''}</p>
    <div class="kpis">${kpi(fmtDuration(sm.active), 'Editing time')}${kpi(fmtNum(sm.sessions), `Sessions over ${sm.days} day${sm.days === 1 ? '' : 's'}`)}${kpi(fmtNum(sm.words), 'Words')}${kpi(fmtNum(sm.edits), 'Edits')}
      ${kpi(pct(sh.typed), 'Typed')}${kpi(pct(sh.pasted), 'Pasted from outside')}${kpi(pct(sh.moved), 'Moved within')}${kpi(fmtNum(sm.pastes), 'Pastes')}</div>
    <h2>Writing patterns</h2>
    ${S.a.flags.length ? `<table><tr><th>When</th><th>Pattern</th></tr>${S.a.flags.map(f => `<tr><td>${esc(fmtDateTime(f.t))}</td><td><b>${esc(f.title)}</b><br><span class="q">${esc(f.detail)}</span></td></tr>`).join('')}</table>` : '<p>Nothing unusual: the document was written and revised gradually.</p>'}
    <p class="disclaimer">These patterns can have ordinary explanations, such as pasting your own notes, dictation or fast typing. They are a starting point for a conversation, not proof.</p>
    <h2>Contributors</h2>
    <table><tr><th>Name</th><th>Share of final text</th><th>Editing time</th><th>Typed</th><th>Pasted</th><th>Deleted</th></tr>
    ${S.a.contributors.map(c => `<tr><td>${esc(c.name)}</td><td>${pct(c.share)}</td><td>${fmtDuration(c.active)}</td><td>${fmtNum(c.typed)}</td><td>${fmtNum(c.pasted)}</td><td>${fmtNum(c.deleted)}</td></tr>`).join('')}</table>
    <h2>Writing sessions</h2>
    <table><tr><th>Date</th><th>Time</th><th>Editing</th><th>Typed</th><th>Pasted</th><th>Deleted</th></tr>
    ${S.a.sessions.map(s => `<tr><td>${esc(fmtDate(s.start))}</td><td>${fmtTime(s.start)}–${fmtTime(s.end)}</td><td>${fmtDuration(s.active)}</td><td>${fmtNum(s.typed)}</td><td>${fmtNum(s.pasted)}</td><td>${fmtNum(s.deleted)}</td></tr>`).join('')}</table>
    <h2>Pastes and large deletions</h2>
    ${S.a.events.length ? `<table><tr><th>When</th><th>What</th><th>Who</th><th>Text</th></tr>${S.a.events.slice(0, 200).map(e => `<tr><td>${esc(fmtDateTime(e.t))}</td><td>${e.type === 'paste' ? 'Pasted' : e.type === 'move' ? 'Moved' : 'Deleted'} ${fmtNum(e.len)}</td><td>${esc(userName(e.u))}</td><td class="q">${esc(snippet(e.text, 240))}</td></tr>`).join('')}</table>${S.a.events.length > 200 ? `<p class="q">…and ${S.a.events.length - 200} more (export the CSV for all of them).</p>` : ''}` : '<p>None.</p>'}
    <h2>Final text</h2>
    <p class="disclaimer">Highlighted: <span style="background:#fde7b0">pasted from outside the document</span>, <span style="background:#d7e3ff">moved or copied within it</span>.</p>
    ${S.log.kind === 'presentation' ? `<div class="text">${esc(plainText(end, 0))}</div>` : tabsUsed.map(ti => `${tabsUsed.length > 1 ? `<h2>${esc(tabName(ti))}</h2>` : ''}<div class="text">${textOf(ti)}</div>`).join('')}
    <p class="disclaimer">Made with ReplayDocs from the document’s Google Docs version history, analysed in the browser.</p>`;
  window.print();
}

// ================================================================ settings changes
chrome.storage.onChanged.addListener(async (c, area) => {
  if (area !== 'sync') return;
  const old = settings;
  settings = await getSettings();
  if (!S.log) return;
  if (old.pasteChars !== settings.pasteChars || old.sessionGapMin !== settings.sessionGapMin || old.activeGapMin !== settings.activeGapMin) {
    const pos = S.pos;
    pause();
    runAnalysis();
    seek(pos, { scroll: false });
  }
  if (c.colorBy) setColor(settings.colorBy);
});

setPlayIcon();
load();
