import { hydrateIcons } from './icons.js';
import { getSettings, setSettings } from '../lib/settings.js';
import { CAN_TAB_CAPTURE, BROWSER } from '../lib/platform.js';
import { formatDuration } from '../lib/util.js';

hydrateIcons();
const $ = id => document.getElementById(id);
// Tests open the popup as a page and pass the tab to record.
const forced = new URLSearchParams(location.search).get('tab');
const [tab] = forced ? [await chrome.tabs.get(Number(forced))] : await chrome.tabs.query({ active: true, currentWindow: true });
const s = await getSettings();

// ------------------------------------------------------------ source
const restricted = !tab || !/^(https?|file):/.test(tab.url || '') || /chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org/.test(tab.url || '');
if (!CAN_TAB_CAPTURE) $('srcTab').remove(); // Firefox/Safari: their picker offers windows and screens
else if (restricted) { $('srcTab').disabled = true; $('tabNote').textContent = 'This page can’t be recorded as a tab'; }
if (BROWSER !== 'chrome') $('screenNote').textContent = 'Choose a screen or window';
let source = s.source;
if (!CAN_TAB_CAPTURE && source === 'tab') source = 'screen';
if (source === 'tab' && restricted) source = 'screen';

function paintSource() {
  for (const b of document.querySelectorAll('.src')) b.setAttribute('aria-checked', String(b.dataset.src === source));
  const cam = source === 'camera';
  $('cameraRow').hidden = cam; // the camera is the recording
  $('audioRow').hidden = cam;
  $('audioLabel').textContent = source === 'tab' ? 'Tab audio' : BROWSER === 'chrome' ? 'Tab or system audio' : 'System audio';
  $('cameraNote').textContent = source === 'tab' ? 'Shown as a bubble you can move' : 'Shown in a corner of the video';
  $('camDevRow').hidden = cam || !$('camera').checked || $('camDev').options.length < 2;
}
document.getElementById('sources').addEventListener('click', e => {
  const b = e.target.closest('.src'); if (!b || b.disabled) return;
  source = b.dataset.src; paintSource(); setSettings({ source });
});
document.getElementById('sources').addEventListener('keydown', e => {
  if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
  const all = [...document.querySelectorAll('.src:not([disabled])')];
  const i = all.indexOf(document.activeElement);
  const n = all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length];
  n.focus(); n.click(); e.preventDefault();
});

// ------------------------------------------------------------ options
$('mic').checked = s.mic; $('camera').checked = s.camera; $('audio').checked = s.tabAudio;
$('mic').onchange = e => { setSettings({ mic: e.target.checked }); $('micDevRow').hidden = !e.target.checked || $('micDev').options.length < 2; };
$('camera').onchange = e => { setSettings({ camera: e.target.checked }); paintSource(); };
$('audio').onchange = e => setSettings({ tabAudio: e.target.checked });

// Device pickers (labels are only available once the user has allowed access).
const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []) || [];
function fill(sel, kind, saved, key) {
  const list = devices.filter(d => d.kind === kind && d.label && d.deviceId !== 'communications');
  for (const d of list) { const o = document.createElement('option'); o.value = d.deviceId === 'default' ? '' : d.deviceId; o.textContent = d.label; sel.appendChild(o); }
  sel.value = saved; if (sel.value !== saved) sel.value = '';
  sel.onchange = () => setSettings({ [key]: sel.value });
}
fill($('micDev'), 'audioinput', s.micDeviceId, 'micDeviceId');
fill($('camDev'), 'videoinput', s.cameraDeviceId, 'cameraDeviceId');
$('micDevRow').hidden = !s.mic || $('micDev').options.length < 2;
paintSource();

const sc = (await chrome.commands.getAll()).find(c => c.name === 'toggle-recording')?.shortcut;
if (sc) $('shortcut').textContent = `${sc} starts and stops`;

$('library').onclick = () => { chrome.tabs.create({ url: 'pages/library.html' }); window.close(); };
$('options').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
$('prompter').onclick = async () => { await chrome.runtime.sendMessage({ type: 'open-prompter' }); window.close(); };

// ------------------------------------------------------------ views
function show(which) { for (const id of ['idle', 'busy', 'error']) $(id).hidden = id !== which; }
function showError(text) { show('error'); $('errMsg').textContent = text; }
$('back').onclick = () => show('idle');

$('start').onclick = async () => {
  $('start').disabled = true;
  // Close as soon as the countdown starts on the page (the reply only comes after it).
  const poll = setInterval(async () => {
    const st = await chrome.runtime.sendMessage({ type: 'status' }).catch(() => null);
    if (st && ['countdown', 'recording'].includes(st.state)) window.close();
  }, 200);
  const res = await chrome.runtime.sendMessage({
    type: 'start', mode: source, tabId: tab?.id,
    mic: $('mic').checked, camera: source === 'camera' ? true : $('camera').checked, audio: $('audio').checked,
  }).catch(e => ({ ok: false, error: String(e) }));
  clearInterval(poll);
  $('start').disabled = false;
  if (res?.ok || res?.needsPermission) return window.close();
  if (res?.error === 'cancelled') return show('idle');
  showError(res?.error || 'Couldn’t start recording.');
};

// ------------------------------------------------------------ while recording
let state = null;
function paint(st) {
  if (!st || !['countdown', 'recording', 'paused', 'saving', 'preparing'].includes(st.state)) { if (!$('busy').hidden) window.close(); return; }
  state = st.state;
  show('busy');
  $('clock').textContent = formatDuration(st.elapsed || 0);
  $('stateLabel').classList.toggle('paused', state === 'paused');
  $('stateText').textContent = { countdown: 'Starting…', preparing: 'Waiting for you to choose…', recording: 'Recording', paused: 'Paused', saving: 'Saving…' }[state];
  $('pause').lastChild.nodeValue = state === 'paused' ? ' Resume' : ' Pause';
  $('pause').querySelector('svg')?.remove();
  $('pause').insertAdjacentHTML('afterbegin', state === 'paused'
    ? '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>'
    : '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5.5v13M15 5.5v13"/></svg>');
  $('pause').disabled = !['recording', 'paused'].includes(state);
  $('stop').disabled = state === 'saving' || state === 'preparing';
  $('cancel').disabled = state === 'saving';
}
const ctl = cmd => chrome.runtime.sendMessage({ type: 'control', cmd });
$('pause').onclick = () => ctl(state === 'paused' ? 'resume' : 'pause');
$('stop').onclick = () => { ctl('stop'); $('stop').disabled = true; };
$('cancel').onclick = () => { if (state === 'countdown' || confirm('Discard this recording?')) ctl('cancel').then(() => window.close()); };

paint(await chrome.runtime.sendMessage({ type: 'status' }));
$('start').disabled = false; // ready: every handler is attached
document.body.dataset.ready = '1';
chrome.runtime.onMessage.addListener(msg => {
  if (msg.type !== 'rec-state') return;
  if (msg.saved || msg.cancelled) return window.close();
  paint({ state: msg.state === 'ready' ? 'countdown' : msg.state, elapsed: msg.elapsed });
});
setInterval(async () => { if (!$('busy').hidden) paint(await chrome.runtime.sendMessage({ type: 'status' }).catch(() => null)); }, 1000);
