import { hydrateIcons, initPageChrome, toast, icon } from './icons.js';
import { getSettings, setSettings, DEFAULTS, DIALECTS, RULES, getDictionary, addToDictionary, removeFromDictionary, getDisabledSites, setSiteEnabled } from '../lib/settings.js';
import { BROWSER, BROWSER_NAME, IS_CHROME, ENGINE } from '../lib/platform.js';
import { sortedLangs } from '../lib/languages.js';
import { status, ensureModel, send } from '../lib/prepare.js';

hydrateIcons();
initPageChrome();
let s = await getSettings();
const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const langs = Object.fromEntries(sortedLangs().map(l => [l.code, l.name]));

const SECTIONS = [
  { id: 'writing', title: 'Writing', desc: 'Checks text fields on websites as you type: emails, posts, comments, forms.', rows: [
    { key: 'checkEnabled', type: 'bool', label: 'Check writing as you type', help: 'Underlines spelling, grammar and punctuation mistakes. Hover or click an underline to see the fix.' },
    { key: 'styleSuggestions', type: 'bool', label: 'Clarity and style suggestions', help: 'Also suggests clearer, more fluent wording (blue underlines). Uses the model a little more.', dependsOn: 'checkEnabled' },
    { key: 'dialect', type: 'select', label: 'English', help: 'Spelling and conventions to follow when you write in English. Other languages are detected automatically.', options: DIALECTS },
    { key: 'showButton', type: 'bool', label: 'Show the ReWord button in text fields', help: 'The round button in the corner of the field you’re typing in. It opens rewrites, AI writing, translation and tone.' },
    { key: 'selectionBubble', type: 'bool', label: 'Show a button when you select text', help: 'Translate, explain or define text you select on a page; rewrite text you select in a field.' },
  ]},
  { id: 'rules', title: 'Style rules', desc: 'What clarity and style suggestions look for.', rows: Object.entries(RULES).map(([k, r]) => ({ key: `rules.${k}`, type: 'bool', label: r.label, help: r.help, dependsOn: k === 'oxfordComma' ? null : 'styleSuggestions' })) },
  { id: 'translation', title: 'Translation', rows: [
    { key: 'targetLang', type: 'select', label: 'Translate into', options: langs },
    { key: 'pageMode', type: 'select', label: 'Page translation', help: 'Bilingual keeps the original and adds the translation under each paragraph.', options: { bilingual: 'Bilingual', replace: 'Translation only' } },
    { key: 'docMode', type: 'select', label: 'Document translation', options: { replace: 'Translation only', bilingual: 'Bilingual' } },
    { key: 'subtitles', type: 'bool', label: 'Bilingual subtitles', help: 'When a video shows captions in another language, add the translation under each line (YouTube and videos with captions).' },
  ]},
  { id: 'toolbar', title: 'Toolbar button', rows: [
    { key: 'toolbarIcon', type: 'select', label: 'Icon colour', help: `Pick the one that’s easier to see on your ${BROWSER_NAME} toolbar.`, options: { black: 'Black (for light toolbars)', white: 'White (for dark toolbars)' } },
  ]},
];

const get = k => (k.startsWith('rules.') ? s.rules[k.slice(6)] : s[k]);
async function set(k, v) {
  if (k.startsWith('rules.')) { s.rules = { ...s.rules, [k.slice(6)]: v }; await setSettings({ rules: s.rules }); }
  else { s[k] = v; await setSettings({ [k]: v }); }
}

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  let ctl = '';
  if (r.type === 'bool') ctl = `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`;
  else if (r.type === 'select') ctl = `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>`;
  return `<label class="row" data-row="${r.key}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></label>`;
}

const root = $('sections');
// ---- On-device AI (first)
const ENGINE_INFO = {
  nano: { name: 'Gemini Nano', where: `built into ${BROWSER_NAME}`, req: 'Needs Chrome 138 or later on Windows, macOS or Linux, 22 GB of free disk space, and a GPU with more than 4 GB of memory or 16 GB of RAM. Chrome downloads the model once (about 4 GB) and keeps it up to date; other sites and extensions can share it.' },
  apple: { name: 'Apple Intelligence', where: 'built into macOS', req: 'Needs macOS 26 or later on a Mac with Apple silicon, with Apple Intelligence turned on in System Settings → Apple Intelligence & Siri. macOS downloads and updates the model.' },
  gemma: { name: 'Gemma 4 (E2B)', where: 'open-weights model by Google, run by ReWord inside Firefox', req: 'ReWord downloads the model once (about 3 GB) from Hugging Face and keeps it in Firefox’s storage for this extension. It runs on your graphics card when Firefox allows it (WebGPU), otherwise on the processor (slower). 8 GB of RAM or more recommended.' },
}[ENGINE];
const model = document.createElement('section');
model.className = 'settings'; model.id = 'model';
model.innerHTML = `<div class="sec-head"><h2 class="sec-title">On-device AI</h2><p>Everything ReWord does runs on this computer. Your text, pages and documents are never sent anywhere.</p></div>
  <div class="card"><div class="row"><div class="model"><span class="ico" id="mIco">${icon('model')}</span>
    <span class="lbl"><b>${ENGINE_INFO.name}</b><small>${ENGINE_INFO.where}</small><span class="state" id="mState"><span class="dot"></span><span></span></span>
    <div class="progress" id="mProg" hidden><i></i></div></span></div>
    <span class="ctl"><button class="btn primary" id="mBtn" hidden></button><button class="btn" id="mRemove" hidden>Remove model</button></span></div>
    <div class="row"><span class="lbl"><small>${ENGINE_INFO.req}</small></span></div></div>`;
root.appendChild(model);

async function paintModel() {
  const st = await status().catch(e => ({ state: 'unavailable', message: e.message }));
  const label = { ready: 'Ready', downloadable: 'Not downloaded yet', downloading: 'Downloading…', loading: 'Starting…', unavailable: 'Not available on this computer', error: 'The download stopped. Click Download to resume.' }[st.state] || st.state;
  $('mState').className = `state${st.state === 'ready' ? ' ok' : ''}`;
  $('mState').lastElementChild.textContent = (st.state === 'unavailable' || st.state === 'error') && st.message ? (st.state === 'error' ? `${st.message} Click Download to resume.` : st.message) : label;
  $('mIco').classList.toggle('bad', st.state === 'unavailable');
  $('mBtn').hidden = st.state !== 'downloadable' && st.state !== 'error';
  $('mBtn').textContent = `Download${st.size ? ` (${st.size})` : ''}`;
  $('mProg').hidden = !(st.state === 'downloading' || st.state === 'loading');
  if (st.progress != null) $('mProg').firstElementChild.style.width = `${Math.round(st.progress * 100)}%`;
  $('mRemove').hidden = !(ENGINE === 'gemma' && st.state === 'ready');
  if (st.state === 'downloading' || st.state === 'loading') setTimeout(paintModel, 1000);
}
$('mBtn').onclick = async () => {
  $('mBtn').hidden = true; $('mProg').hidden = false;
  $('mState').lastElementChild.textContent = 'Downloading…';
  try { await ensureModel(p => { $('mProg').firstElementChild.style.width = `${Math.round(p * 100)}%`; }); }
  catch (e) { toast(e.message, 5000); }
  paintModel();
};
$('mRemove').onclick = async () => {
  if (!confirm('Remove the downloaded model? ReWord won’t work until you download it again.')) return;
  await send('removeModel').catch(e => toast(e.message));
  paintModel();
};
paintModel();

for (const sec of SECTIONS) {
  const el = document.createElement('section');
  el.className = 'settings'; el.id = sec.id;
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${sec.title}</h2>${sec.desc ? `<p>${sec.desc}</p>` : ''}</div><div class="card">${sec.rows.map(rowHTML).join('')}</div>`;
  root.appendChild(el);
  // word lists go right after "Style rules"
  if (sec.id === 'rules') {
    const d = document.createElement('section');
    d.className = 'settings'; d.id = 'dictionary';
    d.innerHTML = `<div class="sec-head"><h2 class="sec-title">Personal dictionary</h2><p>Words ReWord never marks as misspelled. Add them from a suggestion card or here.</p></div>
      <div class="card"><div class="row"><span class="lbl addrow"><input class="input" id="newWord" placeholder="Add a word" aria-label="Add a word" spellcheck="false"><button class="btn" id="addWord">Add</button></span></div>
      <div class="words" id="dict" data-empty="Your dictionary is empty."></div></div>`;
    root.appendChild(d);
    const o = document.createElement('section');
    o.className = 'settings'; o.id = 'sites';
    o.innerHTML = `<div class="sec-head"><h2 class="sec-title">Sites where checking is off</h2><p>Turn checking off for a site from the toolbar button or the ReWord button’s menu.</p></div>
      <div class="card"><div class="words" id="siteList" data-empty="Checking is on everywhere."></div></div>`;
    root.appendChild(o);
  }
}

async function paintLists() {
  const dict = await getDictionary();
  $('dict').innerHTML = dict.map(w => `<span class="word">${esc(w)}<button data-w="${esc(w)}" title="Remove" aria-label="Remove ${esc(w)}">${icon('x')}</button></span>`).join('');
  const sites = await getDisabledSites();
  $('siteList').innerHTML = sites.map(h => `<span class="word">${esc(h)}<button data-h="${esc(h)}" title="Turn checking back on" aria-label="Turn checking back on for ${esc(h)}">${icon('x')}</button></span>`).join('');
}
paintLists();
$('dict').onclick = async e => { const w = e.target.closest('[data-w]')?.dataset.w; if (w) { await removeFromDictionary(w); paintLists(); } };
$('siteList').onclick = async e => { const h = e.target.closest('[data-h]')?.dataset.h; if (h) { await setSiteEnabled(h, true); paintLists(); } };
const addWord = async () => { const w = $('newWord').value.trim(); if (!w) return; await addToDictionary(w); $('newWord').value = ''; paintLists(); };
$('addWord').onclick = addWord;
$('newWord').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addWord(); } });
chrome.storage.onChanged.addListener(c => { if (c.dictionary || c.disabledSites) paintLists(); });

// ---- shortcuts, private windows, reset
const cmds = await chrome.commands.getAll().catch(() => []);
const sc = n => cmds.find(c => c.name === n)?.shortcut || 'Not set';
const canChange = IS_CHROME || !!chrome.commands.openShortcutSettings;
const SHORTCUT_HELP = { chrome: 'Change them on Chrome’s keyboard shortcuts page.', firefox: 'Change them in Firefox’s add-ons manager (Manage Extension Shortcuts).', safari: 'Safari doesn’t let you change extension shortcuts.' }[BROWSER];
const PRIVATE = {
  chrome: 'To use ReWord in Incognito windows, turn on “Allow in Incognito” on the extension’s details page. Nothing is stored from them.',
  firefox: 'To use ReWord in private windows, set “Run in Private Windows” to Allow for ReWord in Firefox’s add-ons manager. Nothing is stored from them.',
  safari: 'To use ReWord in private windows, turn on “Allow in Private Browsing” for ReWord in Safari Settings → Extensions. Nothing is stored from them.',
}[BROWSER];
const extra = document.createElement('section');
extra.className = 'settings'; extra.id = 'shortcuts';
extra.innerHTML = `<div class="sec-head"><h2 class="sec-title">Keyboard shortcuts &amp; reset</h2></div>
  <div class="card">
    <div class="row"><span class="lbl"><b>Translate this page</b><small>Press again to show the original.</small></span><span class="ctl"><span class="kbd">${sc('translate-page')}</span></span></div>
    <div class="row"><span class="lbl"><b>Rewrite or translate the selection</b><small>${SHORTCUT_HELP}</small></span><span class="ctl"><span class="kbd">${sc('rewrite-selection')}</span>${canChange ? '<button class="btn" id="scBtn">Change</button>' : ''}</span></div>
    <div class="row"><span class="lbl"><b>${IS_CHROME ? 'Incognito windows' : 'Private windows'}</b><small>${PRIVATE}</small></span></div>
    <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings to their defaults. Your dictionary is kept.</small></span><span class="ctl"><button class="btn" id="reset">Reset</button></span></div>
  </div>`;
root.appendChild(extra);
$('scBtn')?.addEventListener('click', () => { if (IS_CHROME) chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); else chrome.commands.openShortcutSettings(); });

// ---- search
$('q').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase();
  let any = false;
  for (const sec of root.querySelectorAll('section.settings')) {
    let n = 0;
    const title = sec.querySelector('.sec-title').textContent.toLowerCase();
    for (const row of sec.querySelectorAll('.row')) {
      const hit = !q || row.textContent.toLowerCase().includes(q) || title.includes(q);
      row.hidden = !hit; if (hit) n++;
    }
    const words = sec.querySelector('.words');
    if (words && !n && (!q || title.includes(q))) n = 1;
    sec.hidden = !n; any ||= n > 0;
    sec.querySelectorAll('.row').forEach(r => (r.style.borderTop = ''));
    const first = [...sec.querySelectorAll('.row')].find(r => !r.hidden);
    if (first) first.style.borderTop = '0';
  }
  $('noMatch').hidden = any;
});

const rows = SECTIONS.flatMap(x => x.rows);
function paint() {
  for (const r of rows) {
    const input = root.querySelector(`[data-k="${r.key}"]`);
    if (r.type === 'bool') input.checked = !!get(r.key); else input.value = String(get(r.key));
    if (r.dependsOn) root.querySelector(`[data-row="${r.key}"]`).classList.toggle('disabled', !get(r.dependsOn) || (r.dependsOn === 'styleSuggestions' && !s.checkEnabled));
  }
}
paint();
root.addEventListener('change', async e => {
  const k = e.target.dataset.k; if (!k) return;
  const r = rows.find(x => x.key === k);
  await set(k, r.type === 'bool' ? e.target.checked : e.target.value);
  paint();
});
$('reset').onclick = async () => {
  if (!confirm('Restore all settings to their defaults?')) return;
  const keep = await chrome.storage.sync.get(['dictionary', 'disabledSites']);
  await chrome.storage.sync.clear();
  await chrome.storage.sync.set(keep);
  s = await getSettings(); paint(); toast('Defaults restored');
};
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
void DEFAULTS;
