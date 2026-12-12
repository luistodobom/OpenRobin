import { hydrateIcons, initPageChrome, toast } from './icons.js';
import { getSettings, setSettings, QUALITY } from '../lib/settings.js';
import { BROWSER, BROWSER_NAME, IS_CHROME, CAN_DOWNLOAD, CAN_MP4, HAS_OFFSCREEN } from '../lib/platform.js';

hydrateIcons();
initPageChrome();
let s = await getSettings();

const SECTIONS = [
  { title: 'Recording', rows: [
    { key: 'countdown', type: 'select', label: 'Countdown', help: 'Time to get ready before recording starts.', options: { 0: 'Off', 3: '3 seconds', 5: '5 seconds', 10: '10 seconds' }, num: true },
    { key: 'format', type: 'select', label: 'Video format', help: 'MP4 plays everywhere, including QuickTime and phones. WebM files are smaller. You can convert either way from the editor.', options: { auto: CAN_MP4 ? 'Automatic (MP4)' : 'Automatic (WebM)', mp4: 'MP4', webm: 'WebM' } },
    { key: 'quality', type: 'select', label: 'Quality', options: Object.fromEntries(Object.entries(QUALITY).map(([k, v]) => [k, v.label])) },
    { key: 'fps', type: 'select', label: 'Frame rate', options: { 15: '15 fps', 24: '24 fps', 30: '30 fps', 60: '60 fps — smooth motion, larger files' }, num: true },
    { key: 'noiseSuppression', type: 'bool', label: 'Reduce background noise', help: 'Uses the browser’s noise suppression on the microphone.' },
    { key: 'openEditor', type: 'bool', label: 'Open the editor when a recording stops' },
  ]},
  { title: 'Page tools', desc: 'Shown on the page while you record a tab.', rows: [
    { key: 'showControls', type: 'bool', label: 'Show controls on the page', help: 'A small bar with the time, pause, stop and drawing tools. It is part of the recording; collapse it or turn this off for a cleaner video. The toolbar button and keyboard shortcuts always work.' },
    { key: 'clickRings', type: 'bool', label: 'Highlight clicks', help: 'A yellow ring where you click.' },
    { key: 'spotlight', type: 'bool', label: 'Spotlight the cursor', help: 'Darkens the page except around the pointer.' },
  ]},
  { title: 'Camera', rows: [
    { key: 'cameraShape', type: 'select', label: 'Shape', options: { circle: 'Circle', rounded: 'Rounded square' } },
    { key: 'cameraSize', type: 'select', label: 'Size', options: { small: 'Small', medium: 'Medium', large: 'Large' } },
    { key: 'cameraCorner', type: 'select', label: 'Position', help: 'Where the camera starts. On a tab you can drag and resize it while recording.', options: { 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right', 'top-left': 'Top left', 'top-right': 'Top right' } },
    { key: 'mirrorCamera', type: 'bool', label: 'Mirror the camera', help: 'Like looking in a mirror. Text behind you will read backwards in the video.' },
  ]},
  ...(HAS_OFFSCREEN ? [{ title: 'Teleprompter', rows: [
    { key: 'hidePrompter', type: 'bool', label: 'Hide it from screen recordings', help: 'When you record your whole screen, cover the teleprompter in the video with a still image of what was behind it. That area doesn’t update while the teleprompter is over it.' },
  ]}] : []),
  { title: 'Files', rows: [
    { key: 'saveAs', type: 'bool', label: 'Ask where to save', help: 'Show a “Save as” dialog for downloads.' },
    { key: 'filenameTemplate', type: 'text', label: 'File name', help: 'Placeholders: <code>{title}</code> <code>{domain}</code> <code>{date}</code> <code>{time}</code> <code>{timestamp}</code>' },
  ]},
  { title: 'Toolbar button', rows: [
    { key: 'toolbarIcon', type: 'select', label: 'Toolbar icon', help: `${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour (custom themes can make it light even in dark mode), so pick whichever stands out on your toolbar.`, options: { black: 'Black — for light toolbars', white: 'White — for dark toolbars' } },
  ]},
];
const UNSUPPORTED = new Set([...(CAN_DOWNLOAD ? [] : ['saveAs']), ...(CAN_MP4 ? [] : ['format'])]);
for (const sec of SECTIONS) sec.rows = sec.rows.filter(r => !UNSUPPORTED.has(r.key));

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  let ctl;
  if (r.type === 'bool') ctl = `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`;
  else if (r.type === 'select') ctl = `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  else ctl = `<input class="input" type="text" data-k="${r.key}" spellcheck="false">`;
  return `<label class="row" data-row="${r.key}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></label>`;
}
const root = document.getElementById('sections');
const slug = t => t.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
for (const sec of SECTIONS) {
  const el = document.createElement('section');
  el.className = 'settings'; el.id = slug(sec.title);
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${sec.title}</h2>${sec.desc ? `<p>${sec.desc}</p>` : ''}</div><div class="card">${sec.rows.map(rowHTML).join('')}</div>`;
  root.appendChild(el);
}

const cmds = await chrome.commands.getAll();
const sc = n => cmds.find(c => c.name === n)?.shortcut || 'Not set';
const canChangeShortcut = IS_CHROME || !!chrome.commands.openShortcutSettings;
const SHORTCUT_HELP = { chrome: 'Change them on Chrome’s keyboard shortcuts page.', firefox: 'Change them in Firefox’s add-ons manager (Manage Extension Shortcuts).', safari: 'Safari doesn’t let you change extension shortcuts.' }[BROWSER];
const incognitoAllowed = await chrome.extension.isAllowedIncognitoAccess().catch(() => false);
const PRIVATE = {
  chrome: { title: 'Incognito windows', allowed: 'Allowed. Recordings made in incognito are kept only in incognito and deleted when you close all incognito windows.', notAllowed: 'Not allowed. To record in incognito, turn on “Allow in Incognito” on the extension’s details page. Recordings made there are deleted when incognito closes.' },
  firefox: { title: 'Private windows', allowed: 'Allowed. Recordings made in private windows are only listed there and are deleted when you close the last private window.', notAllowed: 'Not allowed. To record in private windows, open about:addons, choose RecordScreen and set “Run in Private Windows” to Allow. Recordings made there are deleted when you close the last private window.' },
  safari: { title: 'Private windows', allowed: 'Allowed. Recordings made in private windows are only listed there and are deleted when you close the last private window.', notAllowed: 'To record in private windows, turn on “Allow in Private Browsing” for RecordScreen in Safari Settings → Extensions.' },
}[BROWSER];
const extra = document.createElement('section');
extra.className = 'settings'; extra.id = 'shortcuts';
extra.innerHTML = `<div class="sec-head"><h2 class="sec-title">Shortcuts, privacy &amp; reset</h2></div>
  <div class="card">
    <div class="row"><span class="lbl"><b>Start or stop recording</b><small>${SHORTCUT_HELP}</small></span><span class="ctl"><span class="kbd">${sc('toggle-recording')}</span>${canChangeShortcut ? '<button class="btn" id="sc">Change</button>' : ''}</span></div>
    <div class="row"><span class="lbl"><b>Pause or resume</b></span><span class="ctl"><span class="kbd">${sc('toggle-pause')}</span></span></div>
    <div class="row"><span class="lbl"><b>Microphone and camera</b><small>Access is given to RecordScreen once, never to the websites you record. ${IS_CHROME ? 'You can review it in Chrome’s site settings.' : ''}</small></span><span class="ctl">${IS_CHROME ? '<button class="btn" id="devPerm">Review</button>' : ''}</span></div>
    <div class="row"><span class="lbl"><b>${PRIVATE.title}</b><small>${incognitoAllowed ? PRIVATE.allowed : PRIVATE.notAllowed}</small></span><span class="ctl">${incognitoAllowed || !IS_CHROME ? '' : '<button class="btn" id="incog">Details</button>'}</span></div>
    <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings to their original defaults. Your recordings are kept.</small></span><span class="ctl"><button class="btn" id="reset">Reset</button></span></div>
  </div>`;
root.appendChild(extra);
document.getElementById('sc')?.addEventListener('click', () => IS_CHROME ? chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }) : chrome.commands.openShortcutSettings());
document.getElementById('incog')?.addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));
document.getElementById('devPerm')?.addEventListener('click', () => chrome.tabs.create({ url: `chrome://settings/content/siteDetails?site=${encodeURIComponent(location.origin)}` }));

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
    sec.querySelectorAll('.row').forEach(r => { r.style.borderTop = ''; });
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
// Hiding the teleprompter changes what the video shows, so it is explained before it's on.
const hideDialog = document.getElementById('hideDialog');
function confirmHide() {
  hideDialog.returnValue = '';
  hideDialog.showModal();
  return new Promise(r => hideDialog.addEventListener('close', () => r(hideDialog.returnValue === 'on'), { once: true }));
}
root.addEventListener('change', async e => {
  const k = e.target.dataset.k; if (!k) return;
  if (k === 'hidePrompter' && e.target.checked && !await confirmHide()) return paint();
  const r = rows.find(x => x.key === k);
  const v = r.type === 'bool' ? e.target.checked : r.num ? Number(e.target.value) : e.target.value;
  s[k] = v; await setSettings({ [k]: v }); paint();
});
document.getElementById('reset').onclick = async () => {
  if (!confirm('Restore all settings to their defaults?')) return;
  await chrome.storage.sync.clear();
  s = await getSettings(); paint(); toast('Defaults restored');
};
