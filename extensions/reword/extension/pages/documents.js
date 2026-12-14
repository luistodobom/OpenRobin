// "Translate documents": pick or drop files, each becomes a row in the list (like
// chrome://downloads) that translates on the device and offers Save when done.
// Files are read here, translated through the background (op "translate"), and saved with
// <a download> + a blob URL (works in Chrome, Firefox and Safari, which has no downloads API).
import { hydrateIcons, initPageChrome, toast, icon } from './icons.js';
import { send, status, ensureTranslation, ensureModel } from '../lib/prepare.js';
import { getSettings, setSettings } from '../lib/settings.js';
import { sortedLangs, langName, normLang } from '../lib/languages.js';
import { ACCEPT, isSupported, translateDocument, inspectDocument } from '../lib/docs/index.js';
import { ENGINE_NAME } from '../lib/platform.js';

hydrateIcons();
initPageChrome();
const $ = id => document.getElementById(id);
const settings = await getSettings();

// ------------------------------------------------------------------ options
for (const { code, name } of sortedLangs()) {
  $('from').add(new Option(name, code));
  $('to').add(new Option(name, code));
}
$('to').value = settings.targetLang;
if (!$('to').value) $('to').value = 'en';
$('mode').value = settings.docMode === 'bilingual' ? 'bilingual' : 'replace';
$('mode').onchange = () => setSettings({ docMode: $('mode').value });

// ------------------------------------------------------------------ choosing files
$('file').accept = ACCEPT;
$('choose').onclick = () => $('file').click();
$('file').onchange = () => { addFiles([...$('file').files]); $('file').value = ''; };
const drop = $('drop');
let dragDepth = 0;
addEventListener('dragenter', e => { if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; $('veil').hidden = false; } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('veil').hidden = true; } });
addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
addEventListener('drop', e => {
  e.preventDefault();
  dragDepth = 0; $('veil').hidden = true;
  addFiles([...(e.dataTransfer?.files || [])]);
});

// documents.html?open=1 (from the popup or the right-click menu): point at the file button.
// Browsers only open a file chooser after a click on this page, so it can't open by itself.
if (new URLSearchParams(location.search).has('open')) {
  drop.classList.add('hint');
  $('dropTitle').textContent = 'Choose a document to translate';
  $('choose').focus();
  setTimeout(() => drop.classList.remove('hint'), 2400);
}

// ------------------------------------------------------------------ jobs
const jobs = [];
let seq = 0;
const fmtSize = n => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

function addFiles(files) {
  const bad = files.filter(f => !isSupported(f.name));
  if (bad.length) toast(bad.length === 1 ? `ReWord can’t translate “${bad[0].name}”. Try a PDF, Office, OpenDocument, EPUB, HTML or text file.` : `${bad.length} files can’t be translated (unsupported type).`, 4000);
  for (const file of files.filter(f => isSupported(f.name))) {
    const job = { id: ++seq, file, from: $('from').value || '', to: $('to').value, mode: $('mode').value, state: 'waiting', progress: 0, info: {} };
    jobs.push(job);
    render(job);
    inspectDocument(file).then(info => { job.info = info; render(job); }, () => {});
  }
  pump();
}

let running = null;
async function pump() {
  if (running) return;
  const job = jobs.find(j => j.state === 'waiting');
  if (!job) return;
  running = job;
  try { await run(job); } finally { running = null; pump(); }
}

// Makes sure the translator for job.from → job.to is on the device. Chrome only downloads a
// language pack (or Gemini Nano) right after a click on this page, so when that is needed the
// row shows a button and waits for it.
async function ready(job) {
  const st = await send('translationStatus', { from: job.from, to: job.to });
  const model = st === 'model' && (await status()).state !== 'ready';
  if (st !== 'download' && !model) return;
  const prepare = () => (st === 'download'
    ? ensureTranslation(job.from, job.to, p => { job.progress = p; render(job); })
    : ensureModel(p => { job.progress = p; render(job); }));
  job.need = st === 'download' ? 'pack' : 'model';
  try {
    job.state = 'downloading'; render(job);
    await prepare();
  } catch (e) {
    if (job.ctl.signal.aborted) throw e;
    // no recent click: ask for one
    job.state = 'needs'; render(job);
    await new Promise((resolve, reject) => {
      job.onGo = async () => {
        job.state = 'downloading'; job.progress = 0; render(job);
        try { await prepare(); resolve(); } catch (err) { reject(err); }
      };
      job.ctl.signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')));
    });
  } finally { job.onGo = null; }
  job.state = 'translating'; job.progress = 0; render(job);
}

async function run(job) {
  job.ctl = new AbortController();
  job.state = 'translating'; job.progress = 0; job.started = Date.now();
  render(job);
  let checked = false;
  const translate = async texts => {
    if (!job.from) {
      const lang = normLang(await send('detect', { text: texts.join('\n').slice(0, 1200) }));
      job.from = lang || 'en';
      render(job);
    }
    if (job.from === job.to) throw new Error(`This document is already in ${langName(job.to)}.`);
    if (!checked) { checked = true; await ready(job); }
    const r = await send('translate', { texts, from: job.from, to: job.to });
    return r.translations;
  };
  try {
    if (job.from) { checked = true; if (job.from === job.to) throw new Error(`This document is already in ${langName(job.to)}.`); await ready(job); }
    const res = await translateDocument(job.file, {
      translate, mode: job.mode, to: job.to, signal: job.ctl.signal,
      onProgress: p => { if (job.state === 'translating') { job.progress = p; render(job); } },
    });
    const ext = (/\.([^.]+)$/.exec(job.file.name)?.[1] || '').toLowerCase();
    const base = job.file.name.replace(/\.[^.]+$/, '');
    job.result = { blob: res.blob, name: `${base} (${langName(job.to)}).${ext}`, url: URL.createObjectURL(res.blob) };
    job.stats = res.stats;
    job.state = 'done';
    toast(`Translated “${job.file.name}”`);
  } catch (e) {
    if (e?.name === 'AbortError' || job.ctl.signal.aborted) job.state = 'cancelled';
    else { job.state = 'error'; job.error = friendly(e); }
  }
  render(job);
}

function friendly(e) {
  const m = e?.message || String(e);
  if (m === 'needs-gesture') return 'Click Translate again to continue.';
  if (/unavailable|not supported|NotSupported/i.test(m)) return `${ENGINE_NAME} can’t translate between these languages on this device.`;
  return m;
}

// ------------------------------------------------------------------ rendering
function statusText(job) {
  const pct = `${Math.round(job.progress * 100)}%`;
  switch (job.state) {
    case 'waiting': return 'Waiting…';
    case 'translating': return job.progress > 0 ? `Translating… ${pct}` : 'Reading the document…';
    case 'downloading': return job.need === 'model' ? `Downloading ${ENGINE_NAME}… ${pct}` : `Downloading the ${langName(job.from)} → ${langName(job.to)} language pack… ${pct}`;
    case 'needs': return job.need === 'model' ? `${ENGINE_NAME} needs to be downloaded once (about 4 GB).` : `The ${langName(job.from)} → ${langName(job.to)} language pack needs to be downloaded once.`;
    case 'done': {
      const s = job.stats || {};
      const what = s.pages ? plural(s.pages, 'page') : s.cues ? plural(s.cues, 'subtitle') : s.segments ? plural(s.segments, 'passage') : '';
      return `Done${what ? ' · ' + what : ''}`;
    }
    case 'cancelled': return 'Cancelled';
    case 'error': return job.error;
  }
  return '';
}

function render(job) {
  $('jobsHead').hidden = !jobs.length;
  let row = document.querySelector(`.job[data-id="${job.id}"]`);
  if (!jobs.includes(job)) { row?.remove(); return; }
  if (!row) {
    row = document.createElement('div');
    row.className = 'job card';
    row.dataset.id = job.id;
    row.setAttribute('role', 'listitem');
    row.innerHTML = `<div class="ficon">${icon('doc')}<span class="ext"></span></div>
      <div class="main"><div class="name"></div><div class="meta"></div>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div>
        <div class="status" aria-live="polite"></div>
        <div class="actions"></div></div>
      <button class="btn icon remove" title="Remove from list" aria-label="Remove from list">${icon('x')}</button>`;
    $('jobs').prepend(row);
    row.querySelector('.remove').onclick = () => removeJob(job);
  }
  const ext = (/\.([^.]+)$/.exec(job.file.name)?.[1] || '').toUpperCase();
  row.querySelector('.ext').textContent = ext.slice(0, 4);
  row.querySelector('.name').textContent = job.state === 'done' ? job.result.name : job.file.name;
  row.querySelector('.name').title = job.file.name;
  const meta = [fmtSize(job.file.size)];
  if (job.info.pages) meta.push(plural(job.info.pages, 'page'));
  meta.push(`${job.from ? langName(job.from) : 'Detect language'} → ${langName(job.to)}`);
  if (job.mode === 'bilingual') meta.push('Bilingual');
  row.querySelector('.meta').textContent = meta.join(' · ');
  const active = job.state === 'translating' || job.state === 'downloading';
  const bar = row.querySelector('.bar');
  bar.hidden = !(active || job.state === 'waiting' || job.state === 'needs');
  bar.classList.toggle('indeterminate', job.state === 'waiting' || (active && job.progress === 0));
  bar.firstChild.style.width = `${Math.round(job.progress * 100)}%`;
  bar.setAttribute('aria-valuenow', Math.round(job.progress * 100));
  const st = row.querySelector('.status');
  st.textContent = statusText(job);
  st.classList.toggle('err', job.state === 'error');
  row.classList.toggle('dim', job.state === 'cancelled' || job.state === 'error');
  // actions
  const acts = row.querySelector('.actions');
  const want = job.state;
  if (acts.dataset.state !== want) {
    acts.dataset.state = want;
    acts.replaceChildren();
    const btn = (label, cls, fn, ic) => { const b = document.createElement('button'); b.className = `btn ${cls}`; b.innerHTML = (ic ? icon(ic) : '') + label; b.onclick = fn; acts.appendChild(b); return b; };
    if (job.state === 'needs') {
      btn(job.need === 'model' ? `Download ${ENGINE_NAME}` : 'Download and translate', 'primary', () => job.onGo?.(), 'download');
      btn('Cancel', '', () => job.ctl?.abort());
    } else if (active || job.state === 'waiting') {
      btn('Cancel', '', () => (job.state === 'waiting' ? removeJob(job) : job.ctl?.abort()));
    } else if (job.state === 'done') {
      const a = document.createElement('a');
      a.className = 'btn primary';
      a.href = job.result.url;
      a.download = job.result.name;
      a.innerHTML = icon('download') + 'Save';
      acts.appendChild(a);
    } else if (job.state === 'cancelled' || job.state === 'error') {
      btn('Try again', '', () => { job.state = 'waiting'; job.progress = 0; job.error = null; render(job); pump(); });
    }
  }
}

function removeJob(job) {
  if (job.state === 'translating' || job.state === 'downloading' || job.state === 'needs') job.ctl?.abort();
  if (job.result?.url) URL.revokeObjectURL(job.result.url);
  jobs.splice(jobs.indexOf(job), 1);
  render(job);
}
$('clear').onclick = () => { for (const j of [...jobs]) if (!['translating', 'downloading', 'needs'].includes(j.state)) removeJob(j); };

addEventListener('beforeunload', e => { if (jobs.some(j => ['translating', 'downloading', 'waiting', 'needs'].includes(j.state))) e.preventDefault(); });

// for tests: translate a File through the same path as the button
globalThis.rwDocs = { addFiles, jobs };
