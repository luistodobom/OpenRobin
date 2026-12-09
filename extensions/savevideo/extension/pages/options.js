import { hydrateIcons, initPageChrome, toast } from './icons.js';
import { getSettings, setSettings, DEFAULTS } from '../lib/settings.js';
import { BROWSER, BROWSER_NAME, IS_CHROME, CAN_DOWNLOAD } from '../lib/platform.js';

hydrateIcons();
initPageChrome();
let s = await getSettings();

const SECTIONS = [
  { title: 'Finding videos', desc: 'SaveVideo lists the media a page loads while you watch it.', rows: [
    { key: 'badge', type: 'bool', label: 'Show the number of videos on the toolbar button' },
    { key: 'detectAudio', type: 'bool', label: 'Find audio files too', help: 'MP3, M4A, Ogg and other audio files, like podcast episodes.' },
    { key: 'minSizeKB', type: 'select', label: 'Ignore files smaller than', help: 'Hides previews, animated thumbnails and ad clips. Streams are always listed.', options: { 0: 'Show everything', 256: '256 KB', 512: '512 KB', 1024: '1 MB', 5120: '5 MB' }, num: true },
    { key: 'ignoredSites', type: 'textarea', label: 'Sites to ignore', help: 'One site per line, e.g. <code>example.com</code>. SaveVideo won’t list anything there. YouTube is never supported.' },
  ]},
  { title: 'Downloads', rows: [
    { key: 'convert', type: 'bool', label: 'Save streams as MP4', help: 'Joins the pieces of HLS and DASH streams, with their sound, into one MP4 file that plays everywhere. No quality is lost. Turn off to keep the stream’s original format (.ts) instead.' },
    { key: 'withSubtitles', type: 'bool', label: 'Also save subtitles', help: 'When a video has subtitles, save them next to it. You can always download them on their own from the quality menu.' },
    { key: 'subtitleFormat', type: 'select', label: 'Subtitle format', options: { srt: 'SRT (most players)', vtt: 'WebVTT (keeps styling)' } },
    { key: 'concurrency', type: 'select', label: 'Parallel connections', help: 'How many pieces of a stream are downloaded at once. Lower it if a site starts refusing requests.', options: { 2: '2', 4: '4', 6: '6', 8: '8', 12: '12' }, num: true },
    { key: 'saveAs', type: 'bool', label: 'Ask where to save each file' },
    { key: 'directory', type: 'text', label: 'Downloads sub-folder', help: 'Relative to your downloads folder, e.g. <code>Videos</code>. Leave blank for the downloads folder itself.' },
    { key: 'filenameTemplate', type: 'text', label: 'File name', help: 'Placeholders: <code>{title}</code> <code>{quality}</code> <code>{site}</code> <code>{date}</code> <code>{time}</code>' },
  ]},
  { title: 'History', rows: [
    { key: 'history', type: 'bool', label: 'Keep a list of downloaded files', help: 'Shown on the Downloads page. Downloads from private windows are never listed.' },
  ]},
  { title: 'Toolbar button', rows: [
    { key: 'toolbarIcon', type: 'select', label: 'Toolbar icon', help: `${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour (custom themes can make it light even in dark mode), so pick whichever stands out on your toolbar.`, options: { black: 'Black — for light toolbars', white: 'White — for dark toolbars' } },
  ]},
];
if (!CAN_DOWNLOAD) for (const sec of SECTIONS) sec.rows = sec.rows.filter(r => !['saveAs', 'directory'].includes(r.key));

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  let ctl = '';
  if (r.type === 'bool') ctl = `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`;
  else if (r.type === 'select') ctl = `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  else if (r.type === 'textarea') ctl = `<textarea class="input" data-k="${r.key}" spellcheck="false" placeholder="example.com"></textarea>`;
  else ctl = `<input class="input" type="text" data-k="${r.key}" spellcheck="false">`;
  return `<label class="row" data-row="${r.key}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></label>`;
}

const root = document.getElementById('sections');
const slug = t => t.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
for (const sec of SECTIONS) {
  const el = document.createElement('section');
  el.className = 'settings';
  el.id = slug(sec.title);
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${sec.title}</h2>${sec.desc ? `<p>${sec.desc}</p>` : ''}</div>
    <div class="card">${sec.rows.map(rowHTML).join('')}</div>`;
  root.appendChild(el);
}

const cmd = (await chrome.commands.getAll()).find(c => c.name === '_execute_action');
const canChangeShortcut = IS_CHROME || !!chrome.commands.openShortcutSettings;
const SHORTCUT_HELP = {
  chrome: 'Change it on Chrome’s keyboard shortcuts page.',
  firefox: 'Change it in Firefox’s add-ons manager (Manage Extension Shortcuts).',
  safari: 'Safari doesn’t let you change extension shortcuts.',
}[BROWSER];
const incognitoAllowed = await chrome.extension.isAllowedIncognitoAccess().catch(() => false);
const PRIVATE = {
  chrome: { title: 'Incognito windows', allowed: 'Allowed. Videos you download in incognito are never added to the history or saved list.', notAllowed: 'Not allowed. To find videos in incognito, turn on “Allow in Incognito” on the extension’s details page. Nothing from incognito is kept.' },
  firefox: { title: 'Private windows', allowed: 'Allowed. Videos you download in private windows are never added to the history or saved list.', notAllowed: 'Not allowed. To use SaveVideo in private windows, open the add-ons manager (about:addons), choose SaveVideo and set “Run in Private Windows” to Allow.' },
  safari: { title: 'Private windows', allowed: 'Allowed. Videos you download in private windows are never added to the history or saved list.', notAllowed: 'To use SaveVideo in private windows, turn on “Allow in Private Browsing” for SaveVideo in Safari Settings → Extensions.' },
}[BROWSER];
const extra = document.createElement('section');
extra.className = 'settings';
extra.id = 'shortcut';
extra.innerHTML = `<div class="sec-head"><h2 class="sec-title">Keyboard shortcut &amp; reset</h2></div>
  <div class="card">
    <div class="row"><span class="lbl"><b>Show videos on this page</b><small>${SHORTCUT_HELP}</small></span>
      <span class="ctl"><span class="kbd">${cmd?.shortcut || 'Not set'}</span>${canChangeShortcut ? '<button class="btn" id="sc">Change</button>' : ''}</span></div>
    <div class="row"><span class="lbl"><b>${PRIVATE.title}</b><small>${incognitoAllowed ? PRIVATE.allowed : PRIVATE.notAllowed}</small></span>
      <span class="ctl">${incognitoAllowed || !IS_CHROME ? '' : '<button class="btn" id="incog">Details</button>'}</span></div>
    <div class="row" id="accessRow"><span class="lbl"><b>Site access</b><small id="accessText"></small></span>
      <span class="ctl"><button class="btn" id="accessBtn" hidden>Allow</button></span></div>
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

// Site access: SaveVideo needs to see media requests on every site to find videos. Chrome grants
// it at install; Firefox and Safari let people withhold it.
async function paintAccess() {
  const all = await chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => true);
  document.getElementById('accessText').textContent = all
    ? 'Allowed on all sites. SaveVideo only reads the type and size of media requests; it never reads page content except to find video players when you open it.'
    : `Not allowed yet, so SaveVideo can’t find videos. ${BROWSER_NAME} asks before giving access.`;
  const btn = document.getElementById('accessBtn');
  btn.hidden = all;
  btn.onclick = async () => { await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false); paintAccess(); };
}
paintAccess();
chrome.permissions.onAdded?.addListener(paintAccess);
chrome.permissions.onRemoved?.addListener(paintAccess);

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
    if (r.dependsOn) root.querySelector(`[data-row="${r.key}"]`).classList.toggle('disabled', !s[r.dependsOn]);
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
