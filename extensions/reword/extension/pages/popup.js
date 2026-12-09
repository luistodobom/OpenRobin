import { hydrateIcons } from './icons.js';
import { getSettings, setSettings, getDisabledSites, setSiteEnabled } from '../lib/settings.js';
import { sortedLangs, langName } from '../lib/languages.js';
import { ENGINE, BROWSER_NAME } from '../lib/platform.js';
import { send, status, ensureModel, ensureTranslation } from '../lib/prepare.js';
import { cite } from '../lib/cite.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const s = await getSettings();
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const host = (() => { try { const u = new URL(tab.url); return /^https?:$/.test(u.protocol) ? u.hostname : ''; } catch { return ''; } })();
const toTab = msg => chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 });

// ------------------------------------------------------------ target language
$('targetLang').innerHTML = sortedLangs().map(l => `<option value="${l.code}">${l.name}</option>`).join('');
$('targetLang').value = s.targetLang;
$('targetLang').addEventListener('change', e => setSettings({ targetLang: e.target.value }));

const cmds = await chrome.commands.getAll().catch(() => []);
$('shortcut').textContent = cmds.find(c => c.name === 'translate-page')?.shortcut || '';
$('translateSub').textContent = s.pageMode === 'replace' ? 'Replaces the text with the translation' : 'Shows the translation under each paragraph';

// ------------------------------------------------------------ page translation
let info = null;
if (host) info = await toTab({ type: 'pageInfo' }).catch(() => null);
if (!info) {
  $('translate').setAttribute('aria-disabled', 'true');
  $('translateSub').textContent = host ? 'Reload the page to use ReWord here' : `${BROWSER_NAME} doesn’t let extensions change this page`;
} else if (info.translated) {
  $('translateLabel').textContent = 'Show original';
  $('translateSub').textContent = `Translated to ${langName(info.to)}`;
}
$('translate').addEventListener('click', async () => {
  if (!info) return;
  const to = $('targetLang').value;
  if (info.translated) { await toTab({ type: 'translatePage' }); return close(); }
  try {
    // Download the language pair here if needed: this click is the user gesture Chrome requires.
    const from = await send('detect', { text: info.sample }).catch(() => info.lang);
    if (from && from !== to) {
      await ensureTranslation(from, to, p => {
        $('translateSub').textContent = `Downloading ${langName(from)} → ${langName(to)}… ${Math.round(p * 100)}%`;
      });
    }
  } catch {}
  await toTab({ type: 'translatePage', to }).catch(() => {});
  close();
});

// ------------------------------------------------------------ cite this page
if (!info?.cite) $('cite').setAttribute('aria-disabled', 'true');
let citeStyle = s.citeStyle || 'apa';
function paintCite() {
  const c = cite(info.cite, citeStyle);
  $('citation').innerHTML = c.html;
  $('citation').dataset.text = c.text;
  for (const b of document.querySelectorAll('.seg [data-style]')) b.setAttribute('aria-checked', String(b.dataset.style === citeStyle));
}
$('cite').addEventListener('click', () => {
  if (!info?.cite) return;
  const open = $('citeBox').hidden;
  $('citeBox').hidden = !open;
  $('cite').setAttribute('aria-expanded', String(open));
  if (open) paintCite();
});
for (const b of document.querySelectorAll('.seg [data-style]')) b.addEventListener('click', () => { citeStyle = b.dataset.style; setSettings({ citeStyle }); paintCite(); });
$('citeCopy').addEventListener('click', async () => {
  const html = `<span>${$('citation').innerHTML}</span>`;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([$('citation').dataset.text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
  } catch { await navigator.clipboard.writeText($('citation').dataset.text).catch(() => {}); }
  $('citeCopy').textContent = 'Copied';
  setTimeout(() => { $('citeCopy').textContent = 'Copy'; }, 1500);
});

$('docs').addEventListener('click', () => { chrome.tabs.create({ url: chrome.runtime.getURL('pages/documents.html?open=1') }); close(); });
$('docsBtn').addEventListener('click', () => { chrome.tabs.create({ url: chrome.runtime.getURL('pages/documents.html?open=1') }); close(); });
$('options').addEventListener('click', () => { chrome.runtime.openOptionsPage(); close(); });

// ------------------------------------------------------------ writing on this site
const disabled = await getDisabledSites();
if (!host) { $('siteRow').setAttribute('aria-disabled', 'true'); $('siteLabel').textContent = 'Check writing on this site'; }
else $('siteLabel').textContent = `Check writing on ${host.replace(/^www\./, '')}`;
$('siteOn').checked = !!host && s.checkEnabled && !disabled.includes(host);
$('siteOn').addEventListener('change', async e => {
  if (e.target.checked && !s.checkEnabled) await setSettings({ checkEnabled: true });
  await setSiteEnabled(host, e.target.checked);
});

// ------------------------------------------------------------ model status / setup
const ENGINE_LABEL = { nano: 'Gemini Nano', apple: 'Apple Intelligence', gemma: 'Gemma' }[ENGINE];
$('engineNote').textContent = `Runs on ${ENGINE_LABEL}, on this device. Nothing you write is sent anywhere.`;

async function paintStatus() {
  const st = await status().catch(e => ({ state: 'unavailable', message: e.message }));
  const box = $('setup'), btn = $('setupBtn'), bar = $('setupBar');
  box.hidden = st.state === 'ready';
  box.classList.toggle('warn', st.state === 'unavailable');
  btn.hidden = st.state !== 'downloadable' && st.state !== 'error';
  bar.hidden = !(st.state === 'downloading' || st.state === 'loading');
  if (st.progress != null) bar.firstElementChild.style.width = `${Math.round(st.progress * 100)}%`;
  if (st.state === 'downloadable') {
    $('setupTitle').textContent = 'Set up on-device AI';
    $('setupMsg').textContent = `ReWord uses ${ENGINE_LABEL}, which runs on your computer. It needs a one-time download (${st.size || 'a few GB'}).`;
    btn.textContent = 'Download';
  } else if (st.state === 'downloading') {
    $('setupTitle').textContent = `Downloading ${ENGINE_LABEL}…`;
    $('setupMsg').textContent = 'You can close this. The download continues in the background.';
  } else if (st.state === 'loading') {
    $('setupTitle').textContent = `Starting ${ENGINE_LABEL}…`;
    $('setupMsg').textContent = 'This takes a few seconds the first time after the browser starts.';
  } else if (st.state === 'error') {
    $('setupTitle').textContent = 'The download stopped';
    $('setupMsg').textContent = `${st.message || 'Something went wrong.'} Click Resume to continue where it left off.`;
    btn.textContent = 'Resume';
  } else if (st.state === 'unavailable') {
    $('setupTitle').textContent = `${ENGINE_LABEL} isn’t available`;
    $('setupMsg').textContent = st.message || 'The on-device model can’t run on this computer.';
  }
  if (st.state === 'downloading' || st.state === 'loading') setTimeout(paintStatus, 1000);
}
$('setupBtn').addEventListener('click', async () => {
  $('setupBtn').hidden = true;
  $('setupBar').hidden = false;
  $('setupTitle').textContent = `Downloading ${ENGINE_LABEL}…`;
  $('setupMsg').textContent = 'You can close this. The download continues in the background.';
  try {
    await ensureModel(p => { $('setupBar').firstElementChild.style.width = `${Math.round(p * 100)}%`; });
  } catch (e) { $('setupMsg').textContent = e.message; }
  paintStatus();
});
paintStatus();
