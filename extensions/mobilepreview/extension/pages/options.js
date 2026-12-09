import { hydrateIcons, initPageChrome, toast } from './icons.js';
import { getSettings, setSettings } from '../lib/settings.js';
import { BROWSER, BROWSER_NAME, IS_CHROME, CAN_RECORD, CAN_CROP_RECORDING } from '../lib/platform.js';
import { supportedMime } from './recorder.js';

hydrateIcons();
initPageChrome();
let s = await getSettings();
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const videoOptions = { auto: 'Automatic' };
if (CAN_RECORD) {
  if (supportedMime('webm')) videoOptions.webm = 'WebM';
  if (supportedMime('mp4')) videoOptions.mp4 = 'MP4';
  videoOptions.gif = 'GIF (no sound)';
}

const SECTIONS = [
  { title: 'Display', desc: 'How devices look in the preview. You can also change these from the Display menu there.', rows: [
    { key: 'frame', type: 'bool', label: 'Device frame', help: 'Draw the phone, tablet or laptop around the screen.' },
    { key: 'statusBar', type: 'bool', label: 'Status bar', help: 'Clock, signal and battery at the top of the screen, coloured like the page’s theme colour.' },
    { key: 'browserBars', type: 'bool', label: 'Browser address bar', help: 'The mobile browser’s address bar, which takes room from the page like on a real phone. Turn off for app mode, as if the site were installed as a web app.' },
    { key: 'keyboard', type: 'bool', label: 'On-screen keyboard', help: 'Slides up when you click into a text field, like on a phone. You can click its keys or type normally.' },
    { key: 'touch', type: 'bool', label: 'Touch emulation', help: 'Drag to scroll with momentum, touch events, a round touch pointer, and touch-only styles. Pages also see the device’s touch support.' },
    { key: 'hideScrollbars', type: 'bool', label: 'Hide scrollbars', help: 'Phones and tablets don’t show scrollbars that take up room.' },
    { key: 'background', type: 'color', label: 'Background', help: 'The colour behind the devices. By default it follows your browser’s light or dark mode.' },
  ]},
  { title: 'Several devices', rows: [
    { key: 'syncScroll', type: 'bool', label: 'Scroll together', help: 'Scrolling one device scrolls the others to the same place.' },
    { key: 'syncNav', type: 'bool', label: 'Navigate together', help: 'Following a link, going back or entering an address on one device does the same on the others.' },
  ]},
  { title: 'Screenshots', rows: [
    { key: 'shotFormat', type: 'select', label: 'Format', options: { png: 'PNG', webp: 'WebP — smaller', jpeg: 'JPEG — smallest' }, help: 'PNG and WebP are transparent around the frame; JPEG has a white background.' },
    { key: 'shotFrame', type: 'bool', label: 'Include the device frame', help: 'Off: just the screen, like a screenshot taken on the device.' },
  ]},
  ...(CAN_RECORD ? [{ title: 'Recording', desc: CAN_CROP_RECORDING
    ? `When you record, ${BROWSER_NAME} asks to share this tab; the video shows just the device.`
    : `When you record, ${BROWSER_NAME} asks which window or screen to share, and records all of it.`, rows: [
    { key: 'videoFormat', type: 'select', label: 'Video format', options: videoOptions, help: 'Automatic picks WebM where the browser records it, otherwise MP4.' },
    { key: 'mic', type: 'bool', label: 'Record the microphone', help: `${BROWSER_NAME} asks for permission the first time.` },
    { key: 'camera', type: 'bool', label: 'Show the camera', help: 'A round camera bubble on the device, which you can drag anywhere. It’s part of the video.' },
  ]}] : []),
  { title: 'Toolbar button', rows: [
    { key: 'toolbarIcon', type: 'select', label: 'Toolbar icon', help: `${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour (custom themes can make it light even in dark mode), so pick whichever stands out on your toolbar.`, options: { black: 'Black — for light toolbars', white: 'White — for dark toolbars' } },
  ]},
];

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  let ctl = '';
  if (r.type === 'bool') ctl = `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`;
  else if (r.type === 'select') ctl = `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  else if (r.type === 'color') ctl = `<span class="color-ctl"><select class="input" data-k="${r.key}" data-color><option value="">Follow browser theme</option><option value="custom">Custom colour</option></select><input type="color" data-color-of="${r.key}" aria-label="Colour"></span>`;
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

// ---------------------------------------------------------------- your devices
const devSec = document.createElement('section');
devSec.className = 'settings'; devSec.id = 'your-devices';
devSec.innerHTML = `<div class="sec-head"><h2 class="sec-title">Your devices</h2><p>Add any screen size. Your devices appear in the device menu of the preview.</p></div>
  <div class="card"><div id="devList"></div>
    <form class="devform" id="devForm" autocomplete="off">
      <label class="wide">Name<input class="input" name="name" required maxlength="40" placeholder="e.g. Kiosk portrait"></label>
      <label>Type<select class="input" name="type"><option value="phone">Phone</option><option value="tablet">Tablet</option><option value="desktop">Laptop / desktop</option></select></label>
      <label>Pixel ratio<input class="input" name="dpr" type="number" min="1" max="5" step="0.025" value="2" required></label>
      <label>Width (CSS px)<input class="input" name="w" type="number" min="200" max="3840" value="390" required></label>
      <label>Height (CSS px)<input class="input" name="h" type="number" min="200" max="3840" value="844" required></label>
      <label class="wide">Frame<select class="input" name="frame"><option value="">Generic frame for the type</option><option value="none">No frame</option></select></label>
      <label class="full">User agent <span class="muted">(optional: leave blank for the type’s usual browser)</span><input class="input" name="ua" spellcheck="false"></label>
      <div class="actions"><button type="reset" class="btn ghost">Clear</button><button class="btn primary" id="devSave">Add device</button></div>
    </form>
  </div>`;
root.appendChild(devSec);
let editing = null;
function paintDevices() {
  const list = s.customDevices || [];
  document.getElementById('devList').innerHTML = list.length
    ? list.map(d => `<div class="row devrow"><span class="lbl"><b>${esc(d.name)}</b><small>${d.w} × ${d.h} · ${d.dpr}× · ${{ phone: 'Phone', tablet: 'Tablet', desktop: 'Laptop / desktop' }[d.type] || 'Phone'}${d.ua ? ' · custom user agent' : ''}</small></span>
        <span class="ctl"><button class="btn icon" data-edit="${esc(d.id)}" title="Edit" aria-label="Edit ${esc(d.name)}" data-icon="edit"></button><button class="btn icon" data-del="${esc(d.id)}" title="Delete" aria-label="Delete ${esc(d.name)}" data-icon="trash"></button></span></div>`).join('')
    : '<div class="row"><span class="lbl muted">No devices of your own yet.</span></div>';
  hydrateIcons(document.getElementById('devList'));
}
paintDevices();
const form = document.getElementById('devForm');
form.addEventListener('submit', async e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(form));
  const d = { id: editing || `custom-${Date.now().toString(36)}`, name: f.name.trim(), type: f.type, w: +f.w, h: +f.h, dpr: +f.dpr, ua: f.ua.trim() || undefined, frame: f.frame || undefined };
  const list = [...(s.customDevices || [])];
  const i = list.findIndex(x => x.id === d.id);
  if (i >= 0) list[i] = d; else list.push(d);
  s.customDevices = list;
  await setSettings({ customDevices: list });
  toast(editing ? 'Device saved' : `Added ${d.name}`);
  editing = null; form.reset(); document.getElementById('devSave').textContent = 'Add device';
  paintDevices();
});
form.addEventListener('reset', () => { editing = null; document.getElementById('devSave').textContent = 'Add device'; });
document.getElementById('devList').addEventListener('click', async e => {
  const del = e.target.closest('[data-del]'), ed = e.target.closest('[data-edit]');
  if (del) {
    const d = s.customDevices.find(x => x.id === del.dataset.del);
    if (!confirm(`Delete “${d.name}”?`)) return;
    s.customDevices = s.customDevices.filter(x => x !== d);
    await setSettings({ customDevices: s.customDevices });
    paintDevices();
  } else if (ed) {
    const d = s.customDevices.find(x => x.id === ed.dataset.edit);
    editing = d.id;
    for (const k of ['name', 'type', 'w', 'h', 'dpr', 'ua', 'frame']) form.elements[k].value = d[k] ?? '';
    document.getElementById('devSave').textContent = 'Save device';
    form.elements.name.focus();
  }
});

// ---------------------------------------------------------------- shortcut, access, reset
const cmd = (await chrome.commands.getAll()).find(c => c.name === 'open-preview');
const canChangeShortcut = IS_CHROME || !!chrome.commands.openShortcutSettings;
const SHORTCUT_HELP = {
  chrome: 'Change it on Chrome’s keyboard shortcuts page.',
  firefox: 'Change it in Firefox’s add-ons manager (Manage Extension Shortcuts).',
  safari: 'Safari doesn’t let you change extension shortcuts.',
}[BROWSER];
const extra = document.createElement('section');
extra.className = 'settings'; extra.id = 'shortcut';
extra.innerHTML = `<div class="sec-head"><h2 class="sec-title">Keyboard shortcut, site access &amp; reset</h2></div>
  <div class="card">
    <div class="row"><span class="lbl"><b>Preview the current page</b><small>${SHORTCUT_HELP}</small></span>
      <span class="ctl"><span class="kbd">${cmd?.shortcut || 'Not set'}</span>${canChangeShortcut ? '<button class="btn" id="sc">Change</button>' : ''}</span></div>
    <div class="row"><span class="lbl"><b>Site access</b><small id="accessText"></small></span>
      <span class="ctl"><button class="btn" id="accessBtn"></button></span></div>
    <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings to their defaults. Your devices are kept.</small></span>
      <span class="ctl"><button class="btn" id="reset">Reset</button></span></div>
  </div>`;
root.appendChild(extra);
document.getElementById('sc')?.addEventListener('click', e => {
  e.preventDefault();
  if (IS_CHROME) chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  else chrome.commands.openShortcutSettings();
});
async function paintAccess() {
  const ok = await chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => false);
  document.getElementById('accessText').textContent = ok
    ? 'Allowed. MobilePreview can show sites inside its preview tab. It doesn’t touch pages in your other tabs.'
    : 'Not allowed yet. The preview asks for it the first time you open it.';
  const btn = document.getElementById('accessBtn');
  btn.textContent = ok ? 'Remove access' : 'Allow';
  btn.onclick = async () => {
    if (ok) await chrome.permissions.remove({ origins: ['<all_urls>'] }).catch(() => false);
    else await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
    paintAccess();
  };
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
    const form = sec.querySelector('.devform'); if (form) form.hidden = !!q && !sec.querySelector('.sec-title').textContent.toLowerCase().includes(q);
    sec.hidden = !n && (!form || form.hidden); any ||= !sec.hidden;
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
    if (r.type === 'bool') input.checked = !!s[r.key];
    else if (r.type === 'color') {
      input.value = s[r.key] ? 'custom' : '';
      const c = root.querySelector(`[data-color-of="${r.key}"]`);
      c.hidden = !s[r.key]; c.value = s[r.key] || '#e8eaed';
    } else input.value = String(s[r.key]);
  }
}
paint();
root.addEventListener('change', async e => {
  const k = e.target.dataset.k || e.target.dataset.colorOf; if (!k) return;
  const r = rows.find(x => x.key === k); if (!r) return;
  let v;
  if (r.type === 'bool') v = e.target.checked;
  else if (r.type === 'color') v = e.target.dataset.colorOf ? e.target.value : e.target.value === 'custom' ? (s[k] || '#e8eaed') : '';
  else v = e.target.value;
  s[k] = v;
  await setSettings({ [k]: v });
  paint();
});
chrome.storage.onChanged.addListener(async (c, area) => { if (area === 'sync') { s = await getSettings(); paint(); paintDevices(); } });

document.getElementById('reset').onclick = async () => {
  if (!confirm('Restore all settings to their defaults? Your devices are kept.')) return;
  const keep = s.customDevices;
  await chrome.storage.sync.clear();
  await setSettings({ customDevices: keep });
  s = await getSettings(); paint(); toast('Defaults restored');
};
if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
