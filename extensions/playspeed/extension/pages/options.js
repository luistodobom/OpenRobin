import { hydrateIcons, icon, toast, openShortcuts } from './icons.js';
import { getSettings, setSettings, DEFAULTS, KEY_LABELS } from '../lib/settings.js';
import { BROWSER, BROWSER_NAME, IS_CHROME, CAN_EDIT_SHORTCUTS } from '../lib/platform.js';

let s = await getSettings();

const SECTIONS = [
  { id: 'overlay', title: 'Overlay', desc: 'The speed control drawn on videos. Click its speed to open pitch, loops and more.', rows: [
    { key: 'overlayMode', type: 'select', label: 'Show the overlay', options: { hover: 'When the pointer is over the video', always: 'Always', change: 'Only briefly when the speed changes', off: 'Never (keys still work)' } },
    { key: 'overlayPos', type: 'select', label: 'Position', options: { 'top-left': 'Top left', 'top-center': 'Top centre', 'top-right': 'Top right', 'bottom-left': 'Bottom left', 'bottom-center': 'Bottom centre', 'bottom-right': 'Bottom right' } },
    { key: 'overlaySize', type: 'select', label: 'Size', options: { small: 'Small', normal: 'Normal', large: 'Large' } },
  ]},
  { id: 'speed', title: 'Speed & sound', rows: [
    { key: 'step', type: 'select', label: 'Speed step', help: 'How much the keys, the overlay’s − and + buttons and the mouse wheel change the speed.', options: { 0.05: '0.05×', 0.1: '0.1×', 0.25: '0.25×', 0.5: '0.5×' }, num: true },
    { key: 'keepPitch', type: 'bool', label: 'Keep pitch when changing speed', help: 'Turn off to change speed and pitch together, like a turntable (“varispeed”). You can also switch it in the panel.' },
    { key: 'wheel', type: 'bool', label: 'Shift + scroll over a video changes the speed' },
    { key: 'keepAcross', type: 'bool', label: 'Keep the speed for the next video', help: 'When off, each new video starts at 1×.' },
    { key: 'remember', type: 'select', label: 'Remember speed and pitch', help: 'Restore your settings when you come back. Loops, markers and notes are always saved per video (except in private windows).', options: { off: 'Off', site: 'For each site', video: 'For each video' } },
    { key: 'allFrames', type: 'bool', label: 'Work on embedded videos', help: 'Videos from other sites inside a page, such as YouTube players embedded in articles.' },
  ]},
];

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  let ctl = '';
  if (r.type === 'bool') ctl = `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`;
  else ctl = `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  return `<label class="row" data-row="${r.key}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></label>`;
}
const root = document.getElementById('sections');
function section(id, title, desc, inner) {
  const el = document.createElement('section');
  el.className = 'settings'; el.id = id;
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${title}</h2>${desc ? `<p>${desc}</p>` : ''}</div><div class="card">${inner}</div>`;
  root.appendChild(el);
  return el;
}
for (const sec of SECTIONS) section(sec.id, sec.title, sec.desc, sec.rows.map(rowHTML).join(''));

// ------------------------------------------------------------------ keyboard
const COMMAND_HELP = {
  chrome: `Work in any tab, even when the page isn’t focused. Set them on ${BROWSER_NAME}’s keyboard shortcuts page.`,
  firefox: 'Work in any tab, even when the page isn’t focused. Set them in Firefox’s add-ons manager (Manage Extension Shortcuts).',
  safari: 'Safari doesn’t let you change extension shortcuts.',
}[BROWSER];
const keyRows = Object.keys(DEFAULTS.keys).map(a => `
  <div class="row" data-row="key-${a}"><span class="lbl"><b>${KEY_LABELS[a]}</b></span>
    <span class="ctl"><button class="btn keybtn" data-key="${a}"></button><button class="btn icon" data-clear="${a}" title="Remove" aria-label="Remove shortcut">${icon('x')}</button></span></div>`).join('');
section('keys', 'Keyboard', 'Keys work on pages with a video or audio, unless you’re typing in a text field. Click a shortcut, then press the new keys.', `
  ${keyRows}
  <label class="row" data-row="seekStep"><span class="lbl"><b>Rewind and advance by</b></span><span class="ctl"><select class="input" data-k="seekStep"><option value="2">2 seconds</option><option value="5">5 seconds</option><option value="10">10 seconds</option><option value="15">15 seconds</option><option value="30">30 seconds</option></select></span></label>
  <div class="row"><span class="lbl"><b>Browser shortcuts</b><small>${COMMAND_HELP} <span id="cmds"></span></small></span>
    <span class="ctl">${CAN_EDIT_SHORTCUTS ? '<button class="btn" id="sc">Change</button>' : ''}</span></div>
  <div class="row"><span class="lbl"><b>Restore default keys</b></span><span class="ctl"><button class="btn" id="resetKeys">Restore</button></span></div>`);
const cmds = await chrome.commands?.getAll?.().catch(() => []) || [];
document.getElementById('cmds').textContent = cmds.filter(c => c.shortcut).map(c => `${c.shortcut} — ${c.name === '_execute_action' ? 'open PlaySpeed' : c.description.toLowerCase()}`).join(' · ');
document.getElementById('sc')?.addEventListener('click', openShortcuts);

const pretty = k => !k ? 'Not set' : k.replace('Meta', navigator.platform.startsWith('Mac') ? '⌘' : 'Meta').replace(/Arrow(Up|Down|Left|Right)/, (_, d) => ({ Up: '↑', Down: '↓', Left: '←', Right: '→' })[d]).replaceAll('+', ' + ').replace(/ \+ $/, '+').replace(/^ \+ /, '+').replace(/\+ \+ \+/, '+ +');
function paintKeys() {
  for (const b of root.querySelectorAll('[data-key]')) {
    const k = s.keys[b.dataset.key];
    b.textContent = pretty(k); b.classList.toggle('unset', !k); b.classList.remove('rec');
  }
}
let recording = null;
root.addEventListener('click', async e => {
  const kb = e.target.closest('[data-key]');
  if (kb) {
    if (recording) paintKeys();
    recording = kb.dataset.key;
    kb.textContent = 'Press keys…'; kb.classList.add('rec'); kb.classList.remove('unset');
    return;
  }
  const cl = e.target.closest('[data-clear]');
  if (cl) { s.keys = { ...s.keys, [cl.dataset.clear]: '' }; await setSettings({ keys: s.keys }); paintKeys(); }
});
// Same naming as the content script (content/agent.js keyName).
function keyName(e) {
  let k = e.key;
  if (!k || ['Shift', 'Control', 'Alt', 'Meta', 'Dead', 'Unidentified'].includes(k)) return '';
  if (e.altKey || e.ctrlKey || e.metaKey) {
    if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
    else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
  }
  if (k === ' ') k = 'Space';
  if (k.length === 1) k = k.toUpperCase();
  const mods = [];
  if (e.ctrlKey) mods.push('Ctrl'); if (e.altKey) mods.push('Alt');
  if (e.shiftKey && (k.length > 1 || /^[A-Z0-9]$/.test(k))) mods.push('Shift');
  if (e.metaKey) mods.push('Meta');
  return [...mods, k].join('+');
}
addEventListener('keydown', async e => {
  if (!recording) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === 'Escape') { recording = null; paintKeys(); return; }
  const name = keyName(e);
  if (!name) return;
  if (['Tab', 'Enter'].includes(name)) { toast('That key is needed to use the page. Pick another.'); return; }
  const clash = Object.keys(s.keys).find(a => a !== recording && s.keys[a]?.toUpperCase() === name.toUpperCase());
  const keys = { ...s.keys, [recording]: name };
  if (clash) { keys[clash] = ''; toast(`Removed it from “${KEY_LABELS[clash]}”`); }
  s.keys = keys; recording = null;
  await setSettings({ keys });
  paintKeys();
}, true);
document.getElementById('resetKeys').onclick = async () => { s.keys = { ...DEFAULTS.keys }; await setSettings({ keys: s.keys }); paintKeys(); toast('Default keys restored'); };

// ------------------------------------------------------------------ sites
const sitesSec = section('sites', 'Sites', null, `
  <div class="row col"><span class="lbl"><b>PlaySpeed is turned off on</b><small>Videos there play normally and PlaySpeed’s keys are not used.</small></span><div class="sites" id="sites"></div></div>
  <div class="row"><span class="lbl"><b>Toolbar icon</b><small>${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour, so pick whichever stands out on yours.</small></span><span class="ctl"><select class="input" data-k="toolbarIcon"><option value="black">Black — for light toolbars</option><option value="white">White — for dark toolbars</option></select></span></div>`);
function paintSites() {
  const box = document.getElementById('sites');
  box.innerHTML = '';
  for (const h of s.disabledSites || []) {
    const c = document.createElement('span');
    c.className = 'site-chip';
    c.innerHTML = `<span></span><button class="btn icon" title="Turn PlaySpeed back on here" aria-label="Turn back on">${icon('x')}</button>`;
    c.firstChild.textContent = h;
    c.querySelector('button').onclick = async () => { s.disabledSites = s.disabledSites.filter(x => x !== h); await setSettings({ disabledSites: s.disabledSites }); paintSites(); };
    box.appendChild(c);
  }
}

// ------------------------------------------------------------------ your data
const PRIVATE = {
  chrome: 'In incognito windows nothing is saved: loops, markers and notes last until you close the tab.',
  firefox: 'In private windows nothing is saved: loops, markers and notes last until you close the tab.',
  safari: 'In private windows nothing is saved: loops, markers and notes last until you close the tab.',
}[BROWSER];
section('data', 'Your data', 'Everything stays on this device. Nothing is sent anywhere.', `
  <div class="row"><span class="lbl"><b>Time saved by watching faster</b><p class="stat" id="saved">–</p></span></div>
  <div class="row"><span class="lbl"><b>Saved loops, markers and notes</b><small id="dataText">–</small><small>${PRIVATE}</small></span><span class="ctl"><button class="btn danger" id="clearData">Delete</button></span></div>
  <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings and keys to their defaults.</small></span><span class="ctl"><button class="btn" id="reset">Reset</button></span></div>`);
const fmtDur = sec => {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${sec % 60} s` : `${sec} s`;
};
async function paintData() {
  const all = await chrome.storage.local.get(null);
  document.getElementById('saved').textContent = fmtDur(all.timeSaved || 0);
  const vids = Object.keys(all).filter(k => k.startsWith('v:')).length;
  const sites = Object.keys(all).filter(k => k.startsWith('site:')).length;
  document.getElementById('dataText').textContent = vids || sites
    ? `${vids} video${vids === 1 ? '' : 's'}${sites ? ` and ${sites} site${sites === 1 ? '' : 's'}` : ''} with saved data.` : 'Nothing saved yet.';
}
document.getElementById('clearData').onclick = async () => {
  if (!confirm('Delete all saved loops, markers, notes and remembered speeds? This can’t be undone.')) return;
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter(k => k.startsWith('v:') || k.startsWith('site:')));
  paintData(); toast('Deleted');
};
document.getElementById('reset').onclick = async () => {
  if (!confirm('Restore all settings to their defaults?')) return;
  await chrome.storage.sync.clear();
  s = await getSettings(); paint(); toast('Defaults restored');
};

// ------------------------------------------------------------------ generic rows
const rows = SECTIONS.flatMap(x => x.rows);
function paint() {
  for (const input of root.querySelectorAll('[data-k]')) {
    const k = input.dataset.k;
    if (input.type === 'checkbox') input.checked = !!s[k]; else input.value = String(s[k]);
  }
  paintKeys(); paintSites();
}
root.addEventListener('change', async e => {
  const k = e.target.dataset.k; if (!k) return;
  const r = rows.find(x => x.key === k);
  const v = e.target.type === 'checkbox' ? e.target.checked : (r?.num || k === 'seekStep') ? Number(e.target.value) : e.target.value;
  s[k] = v;
  await setSettings({ [k]: v });
});
chrome.storage.onChanged.addListener(async (c, area) => {
  if (area === 'sync' && !recording) { s = await getSettings(); paint(); }
  if (area === 'local') paintData();
});

// Search, like chrome://settings.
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

// Highlight the nav item for the section in view.
const navItems = [...document.querySelectorAll('#nav a[href^="#"]')];
const io = new IntersectionObserver(entries => {
  for (const en of entries) if (en.isIntersecting) for (const a of navItems) a.classList.toggle('on', a.getAttribute('href') === `#${en.target.id}`);
}, { rootMargin: '-40% 0px -55% 0px' });
for (const sec of root.querySelectorAll('section.settings')) io.observe(sec);

hydrateIcons();
const bar = document.querySelector('.cr-toolbar');
addEventListener('scroll', () => bar.classList.toggle('scrolled', scrollY > 0), { passive: true });
paint(); paintData();
if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
globalThis.psOptions = { ready: true };
