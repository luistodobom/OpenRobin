import { hydrateIcons } from './icons.js';
import { NP, getSettings, setSettings, toggleSite } from '../lib/settings.js';
import { BROWSER_NAME } from '../lib/platform.js';

hydrateIcons();
const $ = id => document.getElementById(id);

// Tests open the popup as a page and pass the tab to act on (?tab=<id>).
const qTab = new URLSearchParams(location.search).get('tab');
const tab = qTab ? await chrome.tabs.get(Number(qTab)) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
const url = tab?.url || '';
const host = NP.hostOf(url);
const STORE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org)/;
const supported = /^(https?|file|ftp):/.test(url) && !STORE.test(url);
const systemDark = matchMedia('(prefers-color-scheme: dark)').matches;

let s = await getSettings();
let privateSites = tab?.incognito ? await chrome.runtime.sendMessage({ type: 'privateSites' }).catch(() => ({})) || {} : {};
let pageStatus = null;

const SLIDERS = [
  { k: 'brightness', label: 'Brightness', min: 50, max: 150, unit: '%' },
  { k: 'contrast', label: 'Contrast', min: 50, max: 150, unit: '%' },
  { k: 'sepia', label: 'Sepia', min: 0, max: 100, unit: '%' },
  { k: 'grayscale', label: 'Grayscale', min: 0, max: 100, unit: '%' },
  { k: 'dimImages', label: 'Dim images', min: 0, max: 80, unit: '%', engines: ['dynamic', 'static'] },
];
$('sliders').innerHTML = SLIDERS.map(x => `<label for="sl-${x.k}" data-k="${x.k}">${x.label}</label><input type="range" id="sl-${x.k}" data-k="${x.k}" min="${x.min}" max="${x.max}" step="1"><output data-k="${x.k}" for="sl-${x.k}"></output>`).join('');

// ---------------------------------------------------------------- which theme we edit
const sitePattern = () => NP.resolve(s, url).sitePattern || host;
const onlySite = () => !!NP.resolve(s, url).sitePattern;
function editedTheme() {
  return onlySite() ? { ...s.theme, ...s.siteThemes[sitePattern()] } : s.theme;
}
async function saveTheme(patch) {
  if (onlySite()) {
    const p = sitePattern();
    await setSettings({ siteThemes: { ...s.siteThemes, [p]: { ...s.siteThemes[p], ...patch } } });
  } else await setSettings({ theme: { ...s.theme, ...patch } });
}

// ---------------------------------------------------------------- paint
function paint() {
  const r = NP.resolve(s, url, { systemDark, privateSites });
  const t = editedTheme();
  $('enabled').checked = s.enabled;
  $('offAll').hidden = s.enabled;
  $('siteTitle').textContent = host ? host : 'This page';
  const siteOn = r.reason !== 'site';
  $('siteOn').checked = supported && siteOn;
  $('siteRow').classList.toggle('disabled', !supported);
  $('siteRow').title = supported ? 'Dark theme on this site' : '';
  let note = '';
  if (!supported) note = `${BROWSER_NAME} doesn’t let extensions change this page`;
  else if (r.reason === 'off') note = 'Turned off everywhere';
  else if (r.reason === 'site') note = s.siteListMode === 'include' ? 'Not in your list of sites' : 'Off on this site';
  else if (r.reason === 'schedule') note = scheduleNote(true);
  else if (pageStatus === 'missing') note = 'Reload the page to apply';
  else if (pageStatus?.isPdf && !s.darkPdf) note = 'PDFs are off — turn them on in Settings';
  else if (pageStatus?.pageState === 'native') note = 'Using the site’s own dark theme';
  else if (pageStatus?.pageState === 'dark') note = 'Already dark';
  else note = tab?.incognito && host in privateSites ? 'On · for this private session' : 'On';
  $('siteNote').textContent = note;
  $('darkNote').hidden = !(r.active && pageStatus?.pageState === 'dark');
  $('forcedNote').hidden = !(r.active && r.forced);

  // theme controls
  const box = $('themeBox');
  box.classList.toggle('off', !supported || !r.active && r.reason !== 'schedule');
  for (const b of $('scheme').querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === t.scheme);
  $('engine').value = t.engine;
  for (const x of SLIDERS) {
    const show = !x.engines || x.engines.includes(t.engine);
    for (const el of $('sliders').querySelectorAll(`[data-k="${x.k}"]`)) el.hidden = !show;
    $(`sl-${x.k}`).value = t[x.k];
    $('sliders').querySelector(`output[data-k="${x.k}"]`).textContent = t[x.k] + x.unit;
  }
  $('onlySite').checked = onlySite();
  $('onlySiteLabel').textContent = host ? `Only for ${host}` : 'Only for this site';
  $('onlySite').closest('.row').hidden = !host;
  $('autoNote').textContent = s.automation !== 'off' && r.reason !== 'schedule' ? scheduleNote(false) : '';
}
function fmt(m) { const d = new Date(); d.setHours(Math.floor(m / 60), m % 60, 0, 0); return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
function scheduleNote(waiting) {
  if (s.automation === 'system') return waiting ? 'Waits for your system’s dark mode' : 'Follows your system’s dark mode';
  if (s.automation === 'time') return waiting ? `Turns on at ${fmt(toMin(s.timeStart))}` : `Scheduled ${fmt(toMin(s.timeStart))}–${fmt(toMin(s.timeEnd))}`;
  if (s.automation === 'location') {
    if (s.latitude == null || s.latitude === '') return 'Sunset to sunrise (set your location in Settings)';
    const t = NP.sunTimes(new Date(), Number(s.latitude), Number(s.longitude));
    if (t.polar) return 'Sunset to sunrise';
    return waiting ? `Turns on at sunset (${fmt(t.sunset)})` : `Sunset to sunrise (${fmt(t.sunset)}–${fmt(t.sunrise)})`;
  }
  return '';
}

// ---------------------------------------------------------------- events
$('enabled').addEventListener('change', e => setSettings({ enabled: e.target.checked }));
$('siteOn').addEventListener('change', async () => {
  await toggleSite(url, { incognito: !!tab.incognito });
  if (tab.incognito) privateSites = await chrome.runtime.sendMessage({ type: 'privateSites' }) || {};
});
$('scheme').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v) saveTheme({ scheme: v }); });
$('engine').addEventListener('change', e => saveTheme({ engine: e.target.value }));
let previewT = 0;
$('sliders').addEventListener('input', e => {
  const k = e.target.dataset.k; if (!k) return;
  const v = Number(e.target.value);
  $('sliders').querySelector(`output[data-k="${k}"]`).textContent = v + '%';
  clearTimeout(previewT);
  previewT = setTimeout(() => chrome.tabs.sendMessage(tab.id, { type: 'preview', theme: { ...editedTheme(), [k]: v } }).catch(() => {}), 40);
});
$('sliders').addEventListener('change', e => { const k = e.target.dataset.k; if (k) saveTheme({ [k]: Number(e.target.value) }); });
$('sliders').addEventListener('dblclick', e => { // double-click a slider to reset it
  const k = e.target.dataset.k; if (k) saveTheme({ [k]: NP.THEME_DEFAULTS[k] });
});
$('onlySite').addEventListener('change', async e => {
  const p = sitePattern();
  const siteThemes = { ...s.siteThemes };
  if (e.target.checked) siteThemes[host] = {}; // starts from the current defaults
  else delete siteThemes[p];
  await setSettings({ siteThemes });
});
$('darkenAnyway').onclick = () => setSettings({ forceSites: [...new Set([...s.forceSites, host])] });
$('undoForce').onclick = () => setSettings({ forceSites: s.forceSites.filter(p => !NP.matches(p, url)) });
$('options').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };

chrome.storage.onChanged.addListener(async (c, area) => {
  if (area === 'session') return;
  s = await getSettings();
  paint();
  setTimeout(readStatus, 350); // the page re-evaluates itself
});

// shortcuts
const cmds = await chrome.commands.getAll().catch(() => []);
const key = n => cmds.find(c => c.name === n)?.shortcut || '';
$('toggleKey').textContent = key('toggle');
$('siteKey').textContent = key('toggle-site') ? `${key('toggle-site')} toggles this site` : '';

async function readStatus() {
  if (!supported || !tab) return;
  try { pageStatus = await chrome.tabs.sendMessage(tab.id, { type: 'status' }, { frameId: 0 }) || 'missing'; }
  catch { pageStatus = 'missing'; }
  paint();
}
chrome.runtime.onMessage.addListener((msg, sender) => { if (msg.type === 'pageState' && sender.tab?.id === tab?.id) { pageStatus = msg.state; paint(); } });
paint();
readStatus();
