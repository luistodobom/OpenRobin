import { hydrateIcons, initPageChrome, toast, icon } from './icons.js';
import { NP, getSettings, setSettings, setUseSync, resetSettings, exportSettings, importSettings, THEME_DEFAULTS } from '../lib/settings.js';
import { BROWSER, BROWSER_NAME, IS_CHROME } from '../lib/platform.js';

hydrateIcons();
initPageChrome();
let s = await getSettings();
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Settings rows. `key` may be "theme.x" for the default theme.
const T = k => `theme.${k}`;
const SECTIONS = [
  { id: 'theme', title: 'Theme', desc: 'How pages look. Sites you customise from the toolbar popup keep their own adjustments.', rows: [
    { key: T('scheme'), type: 'select', label: 'Theme', options: { dark: 'Dark', light: 'Light — brightens dark sites' } },
    { key: T('engine'), type: 'select', label: 'Engine', help: 'Dynamic recolours each part of the page and gives the best result. Invert colours flips the whole page like a photo negative, then flips pictures back; “truer hues” keeps strong colours closer to the original. Simple dark ignores the site’s colours and uses one plain dark style.', options: { dynamic: 'Dynamic (recommended)', filter: 'Invert colours', filterPlus: 'Invert colours, truer hues', static: 'Simple dark' } },
    { key: T('brightness'), type: 'range', label: 'Brightness', min: 50, max: 150 },
    { key: T('contrast'), type: 'range', label: 'Contrast', min: 50, max: 150 },
    { key: T('sepia'), type: 'range', label: 'Sepia', help: 'Warmer, paper-like colours.', min: 0, max: 100 },
    { key: T('grayscale'), type: 'range', label: 'Grayscale', min: 0, max: 100 },
    { key: T('dimImages'), type: 'range', label: 'Dim images', help: 'Darkens photos and videos for night reading (Dynamic and Simple dark engines).', min: 0, max: 80 },
    { key: T('darkBg'), type: 'color', label: 'Background colour', help: 'Dark theme. Page backgrounds are mapped around this colour.', dependsOn: () => s.theme.scheme !== 'light' },
    { key: T('darkText'), type: 'color', label: 'Text colour', help: 'Dark theme.', dependsOn: () => s.theme.scheme !== 'light' },
    { key: T('lightBg'), type: 'color', label: 'Background colour', help: 'Light theme.', dependsOn: () => s.theme.scheme === 'light' },
    { key: T('lightText'), type: 'color', label: 'Text colour', help: 'Light theme.', dependsOn: () => s.theme.scheme === 'light' },
    { key: T('selection'), type: 'colorAuto', label: 'Selection colour', help: 'Colour of selected text.', autoLabel: 'Automatic' },
    { key: T('scrollbar'), type: 'colorAuto', label: 'Scrollbars', help: 'Automatic matches the theme; Native leaves the site’s own scrollbars.', autoLabel: 'Automatic', native: true },
  ]},
  { id: 'schedule', title: 'Schedule', desc: 'When NightPages turns on by itself. The toolbar switch still turns it off completely.', rows: [
    { key: 'automation', type: 'select', label: 'Turn on', help: ' ', options: { off: 'Always', night: 'At night, based on your time zone', system: `When ${BROWSER_NAME} or the system is in dark mode`, time: 'Between set times', location: 'From sunset to sunrise at a place you enter' } },
    { key: 'timeStart', type: 'time', label: 'From', dependsOn: () => s.automation === 'time' },
    { key: 'timeEnd', type: 'time', label: 'Until', dependsOn: () => s.automation === 'time' },
    { key: 'latitude', type: 'coord', label: 'Latitude', help: 'Sunrise and sunset are calculated on your device; your location is never sent anywhere. Use decimal degrees, e.g. 51.5 (north is positive).', min: -90, max: 90, dependsOn: () => s.automation === 'location' },
    { key: 'longitude', type: 'coord', label: 'Longitude', help: 'E.g. −0.12 (east is positive).', min: -180, max: 180, dependsOn: () => s.automation === 'location' },
  ]},
  { id: 'sites', title: 'Sites', custom: 'sites' },
  { id: 'site-fixes', title: 'Site fixes', custom: 'fixes' },
  { id: 'fonts', title: 'Fonts', rows: [
    { key: T('useFont'), type: 'bool', label: 'Change the font', help: 'Use one font for all text. Code and icon fonts are left alone.' },
    { key: T('font'), type: 'font', label: 'Font', dependsOn: () => s.theme.useFont },
    { key: T('textStroke'), type: 'select', label: 'Text stroke', help: 'Makes thin text bolder on dark backgrounds.', num: true, options: { 0: 'None', 0.2: 'Light', 0.4: 'Medium', 0.6: 'Strong', 1: 'Very strong' } },
  ]},
  { id: 'more', title: 'More', rows: [
    { key: 'detectDarkSites', type: 'bool', label: 'Leave dark sites alone', help: 'Sites that are already dark are not changed. The popup offers “Darken anyway”.' },
    { key: 'preferNativeDark', type: 'bool', label: 'Use a site’s own dark theme', help: 'When a site comes with its own dark design, switch that on instead of generating colours.' },
    { key: 'darkPdf', type: 'bool', label: 'Dark PDFs', help: `Darkens PDFs opened in ${BROWSER_NAME}’s PDF viewer (images in them are inverted too).`, browsers: ['chrome'] },
    { key: 'toolbarIcon', type: 'select', label: 'Toolbar icon', help: `${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour, so pick whichever stands out on your toolbar.`, options: { black: 'Black — for light toolbars', white: 'White — for dark toolbars' } },
  ]},
];
for (const sec of SECTIONS) if (sec.rows) sec.rows = sec.rows.filter(r => !r.browsers || r.browsers.includes(BROWSER));

// ---------------------------------------------------------------- values
const get = k => k.startsWith('theme.') ? s.theme[k.slice(6)] : s[k];
async function set(k, v) {
  try {
    if (k.startsWith('theme.')) await setSettings({ theme: { ...s.theme, [k.slice(6)]: v } });
    else await setSettings({ [k]: v });
  } catch (e) { toast(e.message || String(e), 6000); }
}

// ---------------------------------------------------------------- rows
const fonts = chrome.fontSettings ? await chrome.fontSettings.getFontList().catch(() => []) : [];
function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  const k = r.key;
  let ctl = '';
  if (r.type === 'bool') ctl = `<span class="switch"><input type="checkbox" data-k="${k}"><span></span></span>`;
  else if (r.type === 'select') ctl = `<select class="input" data-k="${k}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  else if (r.type === 'range') ctl = `<input type="range" min="${r.min}" max="${r.max}" data-k="${k}" aria-label="${r.label}"><output data-o="${k}"></output>`;
  else if (r.type === 'color') ctl = `<input type="color" data-k="${k}" aria-label="${r.label}"><button class="btn ghost swatch-reset" data-reset="${k}">Reset</button>`;
  else if (r.type === 'colorAuto') ctl = `<select class="input" data-mode="${k}" style="width:140px"><option value="auto">${r.autoLabel}</option>${r.native ? '<option value="native">Native</option>' : ''}<option value="custom">Custom</option></select><input type="color" data-k="${k}" aria-label="${r.label}">`;
  else if (r.type === 'time') ctl = `<input class="input" type="time" data-k="${k}">`;
  else if (r.type === 'coord') ctl = `<input class="input coord" type="number" step="0.01" min="${r.min}" max="${r.max}" data-k="${k}" placeholder="—">`;
  else if (r.type === 'font') ctl = fonts.length
    ? `<select class="input" data-k="${k}"><option value="">Choose a font…</option>${fonts.map(f => `<option value="${esc(f.fontId)}" style="font-family:'${esc(f.fontId)}'">${esc(f.displayName)}</option>`).join('')}</select>`
    : `<input class="input" type="text" data-k="${k}" list="fontNames" placeholder="e.g. Georgia" spellcheck="false"><datalist id="fontNames">${['system-ui', 'sans-serif', 'serif', 'monospace', 'Arial', 'Georgia', 'Helvetica', 'Verdana', 'Times New Roman', 'Trebuchet MS', 'Palatino', 'Menlo', 'Open Sans', 'Roboto'].map(f => `<option value="${f}">`).join('')}</datalist>`;
  const tag = r.type === 'bool' ? 'label' : 'div';
  return `<${tag} class="row" data-row="${k}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></${tag}>`;
}

const root = document.getElementById('sections');
for (const sec of SECTIONS) {
  const el = document.createElement('section');
  el.className = 'settings';
  el.id = sec.id;
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${sec.title}</h2>${sec.desc ? `<p>${sec.desc}</p>` : ''}</div><div class="card${sec.custom ? ' list-card' : ''}" data-card="${sec.custom || ''}">${sec.rows ? sec.rows.map(rowHTML).join('') : ''}</div>`;
  root.appendChild(el);
}
const rows = SECTIONS.flatMap(x => x.rows || []);

// ---------------------------------------------------------------- sites card
const sitesSec = document.getElementById('sites');
sitesSec.querySelector('.card').outerHTML = `
  <div class="card">${rowHTML({ key: 'siteListMode', type: 'select', label: 'Dark theme on', options: { exclude: 'All sites except the ones below', include: 'Only the sites below' } })}</div>
  <div class="sec-head"><h3 class="sec-title sub" id="listTitle"></h3><p>A domain (<code>example.com</code> also covers its subdomains), a wildcard (<code>google.*</code>), a path (<code>example.com/docs</code>) or a regular expression (<code>/news\\.\\w+/</code>).</p></div>
  <div class="card list-card" id="siteList"></div>
  <div class="sec-head"><h3 class="sec-title sub">Sites with their own adjustments</h3><p>Made with “Only for this site” in the toolbar popup.</p></div>
  <div class="card list-card" id="siteThemes"></div>
  <div class="sec-head"><h3 class="sec-title sub">Darkened anyway</h3><p>Sites that looked dark on their own but that you chose to darken.</p></div>
  <div class="card list-card" id="forceSites"></div>`;

function listHTML(items, { empty, add, label }) {
  return (items.length ? items.map((it, i) => `<div class="item"><span class="t" title="${esc(it.text)}">${esc(it.text)}${it.note ? `<small>${esc(it.note)}</small>` : ''}</span><button class="btn icon" data-del="${i}" title="Remove" aria-label="Remove ${esc(it.text)}">${icon('trash')}</button></div>`).join('')
    : `<div class="empty-row">${empty}</div>`) +
    (add ? `<form class="add"><input class="input" name="v" placeholder="${add}" aria-label="${label}" spellcheck="false" autocomplete="off"><button class="btn" type="submit">Add</button></form>` : '');
}
function themeSummary(t) {
  const d = THEME_DEFAULTS, parts = [];
  if (t.scheme && t.scheme !== s.theme.scheme) parts.push(t.scheme === 'light' ? 'light' : 'dark');
  if (t.engine && t.engine !== s.theme.engine) parts.push({ dynamic: 'Dynamic', filter: 'Invert colours', filterPlus: 'Invert colours, truer hues', static: 'Simple dark' }[t.engine]);
  for (const k of ['brightness', 'contrast', 'sepia', 'grayscale', 'dimImages']) if (t[k] != null && t[k] !== d[k]) parts.push(`${{ dimImages: 'dim images' }[k] || k} ${t[k]}%`);
  return parts.join(' · ') || 'same as default';
}
function paintSites() {
  document.getElementById('listTitle').textContent = s.siteListMode === 'include' ? 'Dark theme only on' : 'Never darken';
  const sl = document.getElementById('siteList');
  sl.innerHTML = listHTML(s.siteList.map(t => ({ text: t })), { empty: s.siteListMode === 'include' ? 'No sites yet — NightPages is off everywhere until you add one.' : 'No sites. Every site gets the dark theme.', add: 'Add a site, e.g. example.com', label: 'Add a site' });
  const pats = Object.keys(s.siteThemes);
  document.getElementById('siteThemes').innerHTML = listHTML(pats.map(p => ({ text: p, note: themeSummary(s.siteThemes[p]) })), { empty: 'None yet.' });
  document.getElementById('forceSites').innerHTML = listHTML(s.forceSites.map(t => ({ text: t })), { empty: 'None.' });
}
sitesSec.addEventListener('click', async e => {
  const del = e.target.closest('[data-del]'); if (!del) return;
  const i = Number(del.dataset.del), card = del.closest('.card').id;
  if (card === 'siteList') await set('siteList', s.siteList.filter((_, j) => j !== i));
  if (card === 'forceSites') await set('forceSites', s.forceSites.filter((_, j) => j !== i));
  if (card === 'siteThemes') { const st = { ...s.siteThemes }; delete st[Object.keys(st)[i]]; await set('siteThemes', st); }
});
sitesSec.addEventListener('submit', async e => {
  e.preventDefault();
  const v = cleanPattern(e.target.v.value);
  if (!v) return;
  if (!s.siteList.includes(v)) await set('siteList', [...s.siteList, v]);
});
function cleanPattern(v) {
  v = v.trim();
  if (!v) return '';
  if (v.startsWith('/') && v.lastIndexOf('/') > 0) { try { new RegExp(v.slice(1, v.lastIndexOf('/'))); return v; } catch { toast('That regular expression isn’t valid.'); return ''; } }
  return v.replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}

// ---------------------------------------------------------------- site fixes card
const fixesCard = document.querySelector('[data-card="fixes"]');
document.querySelector('#site-fixes .sec-head').insertAdjacentHTML('beforeend', '<p>For a site that doesn’t look right: add your own CSS, or list elements to flip back (logos, maps, diagrams). Applies with every engine.</p>');
function paintFixes() {
  fixesCard.innerHTML = (s.fixes.length ? s.fixes.map((f, i) => `
    <div class="fix" data-i="${i}">
      <div class="head"><input class="input" data-f="pattern" value="${esc(f.pattern)}" placeholder="Site, e.g. example.com" aria-label="Site" spellcheck="false"><button class="btn icon" data-delfix="${i}" title="Delete fix" aria-label="Delete fix">${icon('trash')}</button></div>
      <label>Invert these elements (CSS selectors, comma separated)</label>
      <textarea data-f="invert" rows="1" spellcheck="false" placeholder=".logo, img.diagram">${esc(f.invert)}</textarea>
      <label>Extra CSS</label>
      <textarea data-f="css" spellcheck="false" placeholder=".header { background: #222 !important; }">${esc(f.css)}</textarea>
    </div>`).join('') : '<div class="empty-row">No site fixes.</div>') +
    `<div class="fixes-foot"><span class="muted small">Fixes are saved when you leave a field.</span><button class="btn" id="addFix">Add a fix</button></div>`;
}
fixesCard.addEventListener('change', async e => {
  const f = e.target.dataset.f; if (!f) return;
  const i = Number(e.target.closest('.fix').dataset.i);
  const fixes = s.fixes.map((x, j) => j === i ? { ...x, [f]: f === 'pattern' ? cleanPattern(e.target.value) : e.target.value } : x);
  await set('fixes', fixes);
  toast('Fix saved');
});
fixesCard.addEventListener('click', async e => {
  if (e.target.closest('#addFix')) {
    await set('fixes', [...s.fixes, { pattern: '', css: '', invert: '' }]);
    fixesCard.querySelector('.fix:last-of-type [data-f="pattern"]')?.focus();
  }
  const d = e.target.closest('[data-delfix]');
  if (d && confirm('Delete this site fix?')) await set('fixes', s.fixes.filter((_, j) => j !== Number(d.dataset.delfix)));
});

// ---------------------------------------------------------------- "More": sync, import/export, shortcuts, reset
const cmds = await chrome.commands.getAll().catch(() => []);
const canChangeShortcut = IS_CHROME || !!chrome.commands.openShortcutSettings;
const SHORTCUT_HELP = { chrome: 'Change them on Chrome’s keyboard shortcuts page.', firefox: 'Change them in Firefox’s add-ons manager (Manage Extension Shortcuts).', safari: 'Safari doesn’t let you change extension shortcuts.' }[BROWSER];
const incognitoAllowed = await chrome.extension.isAllowedIncognitoAccess().catch(() => false);
const PRIVATE = {
  chrome: incognitoAllowed ? 'Allowed. Sites you turn on or off in incognito are forgotten when you close all incognito windows.' : 'Not allowed. To darken incognito tabs, turn on “Allow in Incognito” on the extension’s details page.',
  firefox: incognitoAllowed ? 'Allowed. Sites you turn on or off in private windows are forgotten when you close the last private window.' : 'Not allowed. To darken private windows, open about:addons, choose NightPages and set “Run in Private Windows” to Allow.',
  safari: 'To darken private windows, turn on “Allow in Private Browsing” for NightPages in Safari Settings → Extensions. Sites you turn on or off there are forgotten when you close the last private window.',
}[BROWSER];
const more = document.querySelector('#more .card');
more.insertAdjacentHTML('beforeend', `
  <label class="row" data-row="useSync"><span class="lbl"><b>Sync settings</b><small>Keep settings in your ${BROWSER_NAME} profile so they follow you to other computers.</small></span><span class="ctl"><span class="switch"><input type="checkbox" id="useSync"><span></span></span></span></label>
  <div class="row"><span class="lbl"><b>Keyboard shortcuts</b><small>${cmds.map(c => `${esc(c.description)}: <b class="kbd" style="display:inline">${c.shortcut || 'not set'}</b>`).join(' · ')}. ${SHORTCUT_HELP}</small></span><span class="ctl">${canChangeShortcut ? '<button class="btn" id="sc">Change</button>' : ''}</span></div>
  <div class="row"><span class="lbl"><b>${IS_CHROME ? 'Incognito' : 'Private windows'}</b><small>${PRIVATE}</small></span><span class="ctl">${IS_CHROME && !incognitoAllowed ? '<button class="btn" id="incog">Details</button>' : ''}</span></div>
  <div class="row"><span class="lbl"><b>Back up settings</b><small>Save all settings, sites and fixes to a file, or load them from one.</small></span><span class="ctl"><button class="btn" id="export">Export</button><button class="btn" id="import">Import</button></span></div>
  <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings to their defaults and clear your site lists and fixes.</small></span><span class="ctl"><button class="btn" id="reset">Reset</button></span></div>`);
document.getElementById('sc')?.addEventListener('click', () => IS_CHROME ? chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }) : chrome.commands.openShortcutSettings());
document.getElementById('incog')?.addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));
document.getElementById('useSync').addEventListener('change', async e => { await setUseSync(e.target.checked); toast(e.target.checked ? 'Settings will sync' : 'Settings are saved on this device only'); });
if (!chrome.storage.sync) document.querySelector('[data-row="useSync"]').remove();
document.getElementById('export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([exportSettings(s)], { type: 'application/json' }));
  a.download = `nightpages-settings-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
document.getElementById('import').onclick = () => document.getElementById('importFile').click();
document.getElementById('importFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { await importSettings(await f.text()); toast('Settings imported'); }
  catch (err) { toast(err instanceof SyntaxError ? 'That file isn’t a NightPages settings file.' : err.message, 5000); }
};
document.getElementById('reset').onclick = async () => {
  if (!confirm('Restore all settings to their defaults? Your site lists, site adjustments and fixes will be removed.')) return;
  await resetSettings(); toast('Defaults restored');
};

// ---------------------------------------------------------------- paint & save
function nightHelp() {
  const t = NP.nightTimes();
  const at = m => new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (!t.city) return `Your time zone (${t.zone || 'unknown'}) has no place, so night is ${at(t.sunset)} to ${at(t.sunrise)}.`;
  if (t.polar) return `Time zone: ${t.city}. ${t.polar === 'night' ? 'It is dark all day there now.' : 'The sun does not set there now.'}`;
  return `Time zone: ${t.city}. Dark from sunset (${at(t.sunset)}) to sunrise (${at(t.sunrise)}) today; the times follow the seasons.`;
}
function paint() {
  for (const r of rows) {
    const input = root.querySelector(`[data-k="${r.key}"]`);
    if (!input) continue;
    const v = get(r.key);
    if (r.type === 'bool') input.checked = !!v;
    else if (r.type === 'colorAuto') {
      const mode = v === 'auto' || v === 'native' ? v : 'custom';
      root.querySelector(`[data-mode="${r.key}"]`).value = mode;
      input.hidden = mode !== 'custom';
      if (mode === 'custom') input.value = v;
    } else if (document.activeElement !== input || r.type !== 'coord') input.value = v ?? '';
    const o = root.querySelector(`[data-o="${r.key}"]`);
    if (o) o.textContent = `${v}%`;
    const reset = root.querySelector(`[data-reset="${r.key}"]`);
    if (reset) reset.hidden = v === THEME_DEFAULTS[r.key.slice(6)];
    if (r.dependsOn) {
      const row = root.querySelector(`[data-row="${r.key}"]`);
      const on = r.dependsOn();
      // Scheme-specific colours are hidden; other dependent rows are greyed out.
      if (/Bg|Text/.test(r.key) || /time|latitude|longitude/i.test(r.key)) row.hidden = !on; else row.classList.toggle('disabled', !on);
    }
  }
  root.querySelector('[data-row="automation"] small').textContent = s.automation === 'night' ? nightHelp() : '';
  const lm = root.querySelector('[data-k="siteListMode"]'); if (lm) lm.value = s.siteListMode;
  document.getElementById('useSync').checked = s.useSync;
  paintSites();
  if (!(fixesCard.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName))) paintFixes();
  applySearch();
}

root.addEventListener('input', e => {
  const k = e.target.dataset.k;
  if (k && e.target.type === 'range') root.querySelector(`[data-o="${k}"]`).textContent = `${e.target.value}%`;
});
root.addEventListener('change', async e => {
  const mode = e.target.dataset.mode;
  if (mode) {
    const v = e.target.value === 'custom' ? (root.querySelector(`[data-k="${mode}"]`).value || '#264f78') : e.target.value;
    return set(mode, v);
  }
  const k = e.target.dataset.k; if (!k) return;
  if (k === 'siteListMode') return set(k, e.target.value);
  const r = rows.find(x => x.key === k); if (!r) return;
  let v;
  if (r.type === 'bool') v = e.target.checked;
  else if (r.type === 'range') v = Number(e.target.value);
  else if (r.type === 'coord') { v = e.target.value === '' ? null : Math.min(r.max, Math.max(r.min, Number(e.target.value))); }
  else if (r.num) v = Number(e.target.value);
  else v = e.target.value;
  await set(k, v);
});
root.addEventListener('click', e => {
  const k = e.target.closest('[data-reset]')?.dataset.reset;
  if (k) { e.preventDefault(); set(k, THEME_DEFAULTS[k.slice(6)]); }
});

// "Search settings": filter rows by their text, like chrome://settings.
const q = document.getElementById('q');
function applySearch() {
  const term = q.value.trim().toLowerCase();
  let any = false;
  for (const sec of root.querySelectorAll('section.settings')) {
    const title = sec.querySelector('.sec-title').textContent.toLowerCase();
    let n = 0;
    for (const row of sec.querySelectorAll('.row, .list-card')) {
      const hit = !term || title.includes(term) || row.textContent.toLowerCase().includes(term);
      if (row.classList.contains('row')) row.style.display = hit ? '' : 'none';
      if (hit) n++;
    }
    sec.hidden = !n; any ||= n > 0;
  }
  document.getElementById('noMatch').hidden = any;
}
q.addEventListener('input', applySearch);

// Highlight the section in view in the nav rail.
const navItems = [...document.querySelectorAll('#nav a[href^="#"]')];
const spy = new IntersectionObserver(entries => {
  for (const en of entries) if (en.isIntersecting) navItems.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + en.target.id));
}, { rootMargin: '-60px 0px -70% 0px' });
for (const sec of root.querySelectorAll('section.settings')) spy.observe(sec);

chrome.storage.onChanged.addListener(async (c, area) => { if (area === 'session') return; s = await getSettings(); paint(); });
paint();
if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
