import { hydrateIcons, initPageChrome, toast } from './icons.js';
import { getSettings, setSettings } from '../lib/settings.js';
import { BROWSER, BROWSER_NAME, IS_CHROME } from '../lib/platform.js';
import { clearDocs } from '../lib/db.js';

hydrateIcons();
initPageChrome();
let s = await getSettings();

const SECTIONS = [
  { title: 'Analysis', desc: 'How edits are grouped and labelled. Open replays update when you change these.', rows: [
    { key: 'pasteChars', type: 'select', label: 'Count as a paste', help: 'Text that arrives in a single edit counts as pasted when it is at least this long. Typing, autocorrect and word suggestions add a few characters at a time.', options: { 10: '10 or more characters', 20: '20 or more characters', 40: '40 or more characters', 80: '80 or more characters' }, num: true },
    { key: 'sessionGapMin', type: 'select', label: 'New writing session after', help: 'A pause this long without edits starts a new session.', options: { 10: '10 minutes', 20: '20 minutes', 30: '30 minutes', 60: '1 hour' }, num: true },
    { key: 'activeGapMin', type: 'select', label: 'Count pauses as editing time up to', help: 'Short pauses (thinking, reading back) count towards editing time; longer ones don’t.', options: { 1: '1 minute', 3: '3 minutes', 5: '5 minutes', 10: '10 minutes' }, num: true },
  ]},
  { title: 'Replay', rows: [
    { key: 'speed', type: 'select', label: 'Playback speed', options: { 1: '1× (real time)', 2: '2×', 5: '5×', 10: '10×', 30: '30×', 100: '100×', 500: '500×' }, num: true },
    { key: 'skipIdle', type: 'bool', label: 'Skip pauses', help: 'Jump over the time between edits instead of waiting it out.' },
    { key: 'colorBy', type: 'select', label: 'Colour the text by', options: { none: 'Nothing (show the latest edit)', source: 'Typed or pasted', author: 'Author' } },
  ]},
  { title: 'Library', rows: [
    { key: 'keepLibrary', type: 'bool', label: 'Keep replayed documents', help: 'Saves each document’s history on this device so it opens instantly next time and only new edits are downloaded. Never in private windows.' },
  ]},
  { title: 'Toolbar button', rows: [
    { key: 'toolbarIcon', type: 'select', label: 'Toolbar icon', help: `${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour (custom themes can make it light even in dark mode), so pick whichever stands out on your toolbar.`, options: { black: 'Black — for light toolbars', white: 'White — for dark toolbars' } },
  ]},
];

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  const ctl = r.type === 'bool'
    ? `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`
    : `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  return `<label class="row" data-row="${r.key}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></label>`;
}

const root = document.getElementById('sections');
const slug = t => t.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
for (const sec of SECTIONS) {
  const el = document.createElement('section');
  el.className = 'settings';
  el.id = slug(sec.title);
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${sec.title}</h2>${sec.desc ? `<p>${sec.desc}</p>` : ''}</div><div class="card">${sec.rows.map(rowHTML).join('')}</div>`;
  root.appendChild(el);
}

const cmd = (await chrome.commands.getAll()).find(c => c.name === 'replay-doc');
const canChangeShortcut = IS_CHROME || !!chrome.commands.openShortcutSettings;
const SHORTCUT_HELP = {
  chrome: 'Change it on Chrome’s keyboard shortcuts page.',
  firefox: 'Change it in Firefox’s add-ons manager (Manage Extension Shortcuts).',
  safari: 'Safari doesn’t let you change extension shortcuts.',
}[BROWSER];
const incognitoAllowed = await chrome.extension.isAllowedIncognitoAccess().catch(() => false);
const PRIVATE = {
  chrome: { title: 'Incognito windows', allowed: 'Allowed. Documents replayed in incognito are never added to the library.', notAllowed: 'Not allowed. To replay documents in incognito, turn on “Allow in Incognito” on the extension’s details page. They are never added to the library.' },
  firefox: { title: 'Private windows', allowed: 'Allowed. Documents replayed in private windows are never added to the library.', notAllowed: 'Not allowed. To replay documents in private windows, open about:addons, choose ReplayDocs and set “Run in Private Windows” to Allow.' },
  safari: { title: 'Private windows', allowed: 'Allowed. Documents replayed in private windows are never added to the library.', notAllowed: 'To replay documents in private windows, turn on “Allow in Private Browsing” for ReplayDocs in Safari Settings → Extensions.' },
}[BROWSER];
const extra = document.createElement('section');
extra.className = 'settings';
extra.id = 'more';
extra.innerHTML = `<div class="sec-head"><h2 class="sec-title">Keyboard shortcut, privacy &amp; reset</h2></div>
  <div class="card">
    <div class="row"><span class="lbl"><b>Replay this document</b><small>${SHORTCUT_HELP}</small></span>
      <span class="ctl"><span class="kbd">${cmd?.shortcut || 'Not set'}</span>${canChangeShortcut ? '<button class="btn" id="sc">Change</button>' : ''}</span></div>
    <div class="row"><span class="lbl"><b>${PRIVATE.title}</b><small>${incognitoAllowed ? PRIVATE.allowed : PRIVATE.notAllowed}</small></span>
      <span class="ctl">${incognitoAllowed || !IS_CHROME ? '' : '<button class="btn" id="incog">Details</button>'}</span></div>
    <div class="row"><span class="lbl"><b>Clear the library</b><small>Delete every document history ReplayDocs has kept on this device. The documents themselves aren’t touched.</small></span>
      <span class="ctl"><button class="btn danger" id="clear">Clear</button></span></div>
    <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings to their original defaults.</small></span>
      <span class="ctl"><button class="btn" id="reset">Reset</button></span></div>
  </div>`;
root.appendChild(extra);
document.getElementById('sc')?.addEventListener('click', e => {
  e.preventDefault();
  if (IS_CHROME) chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  else chrome.commands.openShortcutSettings();
});
document.getElementById('incog')?.addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));
document.getElementById('clear').onclick = async () => {
  if (!confirm('Delete every document history kept by ReplayDocs on this device?\n\nThis can’t be undone. The documents themselves aren’t touched.')) return;
  await clearDocs().catch(() => {});
  toast('Library cleared');
};

// "Search settings": filter rows by their label/help text, like chrome://settings.
document.getElementById('q').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase();
  let any = false;
  for (const sec of root.querySelectorAll('section.settings')) {
    let n = 0;
    for (const row of sec.querySelectorAll('.row')) {
      const hit = !q || row.textContent.toLowerCase().includes(q) || sec.querySelector('.sec-title').textContent.toLowerCase().includes(q);
      row.hidden = !hit; if (hit) n++;
    }
    sec.hidden = !n; any ||= n > 0;
    sec.querySelectorAll('.row').forEach(r => r.style.borderTop = '');
    const first = [...sec.querySelectorAll('.row')].find(r => !r.hidden);
    if (first) first.style.borderTop = '0';
  }
  document.getElementById('noMatch').hidden = any;
});

const rows = SECTIONS.flatMap(x => x.rows);
function paint() {
  for (const r of rows) {
    const input = root.querySelector(`[data-k="${r.key}"]`);
    if (r.type === 'bool') input.checked = !!s[r.key]; else input.value = String(s[r.key]);
  }
}
paint();

root.addEventListener('change', async e => {
  const k = e.target.dataset.k; if (!k) return;
  const r = rows.find(x => x.key === k);
  const v = r.type === 'bool' ? e.target.checked : r.num ? Number(e.target.value) : e.target.value;
  s[k] = v;
  await setSettings({ [k]: v });
  paint();
});

document.getElementById('reset').onclick = async () => {
  if (!confirm('Restore all settings to their defaults?')) return;
  await chrome.storage.sync.clear();
  s = await getSettings(); paint(); toast('Defaults restored');
};
