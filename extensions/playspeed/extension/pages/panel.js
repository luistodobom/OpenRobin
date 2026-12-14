// The PlaySpeed panel. One page, three places:
//   • the toolbar popup (no query string): controls the tab's main player;
//   • ?embed=1&tab=&frame= — the panel that opens over a video when its speed readout is clicked;
//   • ?embed=player&tab= — the side panel of the file player (pages/player.html).
// It talks to the content script (content/agent.js) in the player's frame over a port.
import { hydrateIcons, icon, toast, openShortcuts } from './icons.js';
import { CAN_TAB_AUDIO, BROWSER_NAME } from '../lib/platform.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const EMBED = params.get('embed');
let tabId = Number(params.get('tab')) || null;
document.body.classList.toggle('embed', EMBED === '1');
document.body.classList.toggle('side', EMBED === 'player');
$('closeBtn').hidden = EMBED !== '1';

let port = null;
let s = null;          // last state from the agent
let tabOnly = false;   // Tab audio without a player the content script can see
let local = { semis: 0, cents: 0, tuning: 440, eq: { low: 0, mid: 0, high: 0 }, vocal: 0, volume: 1 };
let tabAudioOn = false;

// ------------------------------------------------------------------ formatting
const fmtTime = t => {
  if (!isFinite(t) || t < 0) t = 0;
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
const fmtTimeFine = t => t == null ? '–' : `${fmtTime(t)}.${Math.floor((t % 1) * 10)}`;
const fmtSpeed = v => `${(Math.round(v * 100) / 100).toFixed(2)}×`;
const fmtSemis = v => `${v > 0 ? '+' : ''}${v} semitone${Math.abs(v) === 1 ? '' : 's'}`;
const fmtDb = v => `${v > 0 ? '+' : ''}${v} dB`;
const pct = v => `${Math.round(v * 100)}%`;

// ------------------------------------------------------------------ connection
function send(m) { try { port?.postMessage(m); } catch {} }
const set = p => {
  if (tabOnly) { Object.assign(local, p, p.eq ? { eq: { ...local.eq, ...p.eq } } : {}); pushTabFx(); render(); return; }
  send({ cmd: 'set', patch: p });
};
const act = (name, arg) => send({ cmd: 'act', name, arg });

function show(view) {
  for (const v of ['loading', 'empty', 'off', 'main']) $(v).hidden = v !== view;
  reportHeight();
}

async function connect() {
  const playerUrl = chrome.runtime.getURL('pages/player.html');
  if (EMBED === '1') {
    const frameId = Number(params.get('frame')) || 0;
    // Firefox gives extension pages framed inside a web page no tabs API: go through the background.
    port = chrome.tabs?.connect ? chrome.tabs.connect(tabId, { frameId, name: 'ps-panel' }) : chrome.runtime.connect({ name: `ps-relay:${tabId}:${frameId}` });
  } else if (EMBED === 'player') {
    port = chrome.runtime.connect({ name: `ps-panel:${tabId}` });
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return show('empty');
    tabId = tab.id;
    if (CAN_TAB_AUDIO) tabAudioOn = !!(await chrome.runtime.sendMessage({ type: 'ps:tabState', tabId }).catch(() => null))?.on;
    if (tab.url?.startsWith(playerUrl)) {
      port = chrome.runtime.connect({ name: `ps-panel:${tabId}` });
    } else {
      const { frameId } = await chrome.runtime.sendMessage({ type: 'ps:best', tabId }).catch(() => ({}));
      if (frameId == null) {
        if (tabAudioOn) return enterTabOnly();
        $('tabAudio2').hidden = !CAN_TAB_AUDIO || !/^https?:/.test(tab.url || 'https:');
        if (tab.url && !/^(https?|file):/.test(tab.url)) $('emptyHint').textContent = `${BROWSER_NAME} doesn’t let extensions work on this page. You can still open a file from your computer.`;
        return show('empty');
      }
      port = chrome.tabs.connect(tabId, { frameId, name: 'ps-panel' });
    }
  }
  port.onMessage.addListener(onMsg);
  port.onDisconnect.addListener(() => { port = null; if (!s) show('empty'); });
  send({ cmd: 'get' });
  setTimeout(() => { if (!s && !tabOnly) show('empty'); }, 1500);
}

function onMsg(m) {
  if (m.type === 'state') { s = m.s; render(); }
  else if (m.type === 'time' && s) { Object.assign(s, { time: m.t, duration: m.d, paused: m.paused }); renderTime(); }
}

// ------------------------------------------------------------------ rendering
let lastTab = 'play';
function render() {
  if (tabOnly) return renderTabOnly();
  if (!s) return;
  if (s.disabled) {
    $('offTitle').textContent = `PlaySpeed is off on ${s.site || 'this site'}`;
    $('title').textContent = 'PlaySpeed';
    $('site').textContent = '';
    return show('off');
  }
  if (!s.hasMedia) return show('empty');
  show('main');
  $('title').textContent = s.title || 'PlaySpeed';
  $('title').title = s.title || '';
  $('site').textContent = s.site ? `${s.site}${s.embedded ? ' · embedded player' : ''}` : (EMBED === 'player' ? 'Local file' : '');
  // speed
  if (document.activeElement !== $('speed')) $('speed').value = s.speed;
  $('speedOut').textContent = fmtSpeed(s.speed);
  for (const b of $('presets').children) b.classList.toggle('on', Math.abs(Number(b.dataset.v) - s.speed) < 0.001);
  $('keepPitch').checked = s.keepPitch;
  // pitch
  if (document.activeElement !== $('semis')) $('semis').value = s.semis;
  $('pitchOut').textContent = fmtSemis(s.semis);
  if (document.activeElement !== $('cents')) $('cents').value = s.cents;
  $('centsOut').textContent = `${s.cents > 0 ? '+' : ''}${s.cents} cents`;
  // loop
  const { a, b, on } = s.loop;
  $('loopOn').checked = on;
  $('aOut').textContent = fmtTimeFine(a);
  $('bOut').textContent = fmtTimeFine(b);
  $('loopHint').textContent = a != null && b != null ? `${fmtTimeFine(a)} → ${fmtTimeFine(b)} (${(b - a).toFixed(1)} s)` : 'Set A and B, or press Loop to repeat the next 10 seconds';
  $('rampOn').checked = s.ramp.on;
  $('rampRow').classList.toggle('disabled', !s.ramp.on);
  $('rampStart').value = String(s.ramp.start); $('rampStep').value = String(s.ramp.step); $('rampTarget').value = String(s.ramp.target);
  renderClips(); renderMarkers();
  // sound
  renderSound(s);
  if (document.activeElement !== $('notes')) $('notes').value = s.notes || '';
  $('notesHint').textContent = s.private ? 'Private window: notes are kept only until you close this tab.' : 'Saved on this device for this video.';
  // tab dots
  tabDot('loop', on && a != null);
  tabDot('sound', !!(s.eq.low || s.eq.mid || s.eq.high || s.vocal || s.volume !== 1 || s.tuning !== 440));
  // fx notes
  renderFxNote();
  // menu
  $('mOff').innerHTML = `${icon('power')}Turn off on ${s.site || 'this site'}`;
  $('mOff').hidden = !s.site;
  $('mTab').hidden = !CAN_TAB_AUDIO || !!EMBED;
  $('mTab').innerHTML = `${icon('tab')}<span>${s.tabAudio || tabAudioOn ? 'Stop tab audio' : 'Use tab audio'}<small>${s.tabAudio || tabAudioOn ? 'Go back to changing the player directly' : 'For players whose sound PlaySpeed can’t change directly'}</small></span>`;
  renderTime();
}
function renderSound(v) {
  const ids = [['eqLow', 'lowOut', v.eq.low, fmtDb], ['eqMid', 'midOut', v.eq.mid, fmtDb], ['eqHigh', 'highOut', v.eq.high, fmtDb]];
  for (const [id, out, val, f] of ids) { if (document.activeElement !== $(id)) $(id).value = val; $(out).textContent = f(val); }
  if (document.activeElement !== $('vocal')) $('vocal').value = Math.round(v.vocal * 100);
  $('vocalOut').textContent = v.vocal ? pct(v.vocal) : 'Off';
  if (document.activeElement !== $('volume')) $('volume').value = Math.round(v.volume * 100);
  $('volOut').textContent = pct(v.volume);
  $('tuning').value = String(v.tuning);
}
function tabDot(name, on) {
  const b = document.querySelector(`.tabs [data-tab=${name}]`);
  const has = b.querySelector('.dot');
  if (on && !has) b.insertAdjacentHTML('beforeend', '<span class="dot" aria-hidden="true"></span>');
  if (!on && has) has.remove();
}
function renderFxNote() {
  const fx = s.fx || {};
  let html = '';
  const tabLink = CAN_TAB_AUDIO && !EMBED ? ' <button class="link" data-do="tab">Use tab audio</button> instead.' : CAN_TAB_AUDIO ? ' Open PlaySpeed from the toolbar and choose <b>Use tab audio</b> instead.' : '';
  if (fx.mode === 'tab') html = 'Tab audio is on: pitch and sound settings apply to everything this tab plays.' + (!EMBED ? ' <button class="link" data-do="tabStop">Stop</button>' : '');
  else if (!fx.ok && fx.reason === 'cors') html = `This site’s player doesn’t let extensions process its sound, so pitch and sound settings can’t be applied here. Speed works.${tabLink}`;
  else if (!fx.ok && fx.reason === 'protected') html = `This video is copy-protected, so its sound can’t be processed. Speed works.${tabLink}`;
  else if (!fx.ok && fx.reason === 'gesture') html = 'Click anywhere on the page once, then pitch and sound changes will play.';
  const need = s.semis || s.cents || s.vocal || s.eq.low || s.eq.mid || s.eq.high || s.volume !== 1 || s.tuning !== 440;
  for (const id of ['fxNote', 'fxNote2']) {
    $(id).hidden = !html || (id === 'fxNote' && !need && fx.mode !== 'tab');
    $(id).innerHTML = html;
  }
}
function renderClips() {
  const ul = $('clips');
  if (ul.contains(document.activeElement)) return;
  ul.innerHTML = '';
  for (const c of s.clips) {
    const li = document.createElement('li');
    li.innerHTML = `<button class="go" title="Play this loop">${fmtTime(c.a)}</button><input class="name" aria-label="Loop name" maxlength="80"><span class="meta"></span><button class="btn icon sm" title="Delete" aria-label="Delete loop">${icon('trash')}</button>`;
    li.querySelector('.name').value = c.name;
    li.querySelector('.meta').textContent = `${fmtSpeed(c.speed)}${c.semis ? ` · ${c.semis > 0 ? '+' : ''}${c.semis}` : ''}`;
    li.querySelector('.go').onclick = () => act('clipLoad', { id: c.id });
    li.querySelector('.name').onchange = e => act('clipRename', { id: c.id, name: e.target.value });
    li.querySelector('.btn').onclick = () => act('clipDelete', { id: c.id });
    ul.appendChild(li);
  }
  $('clipsEmpty').hidden = s.clips.length > 0;
  $('saveClip').disabled = s.loop.a == null || s.loop.b == null;
}
function renderMarkers() {
  const ul = $('markers');
  if (!ul.contains(document.activeElement)) {
    ul.innerHTML = '';
    for (const m of s.markers) {
      const li = document.createElement('li');
      li.innerHTML = `<button class="go" title="Jump here">${fmtTime(m.t)}</button><input class="name" aria-label="Marker name" maxlength="80"><button class="btn icon sm" title="Loop to the next marker" aria-label="Loop from here">${icon('loop')}</button><button class="btn icon sm" title="Delete" aria-label="Delete marker">${icon('trash')}</button>`;
      li.querySelector('.name').value = m.name;
      li.querySelector('.go').onclick = () => act('markerGo', { id: m.id });
      li.querySelector('.name').onchange = e => act('markerRename', { id: m.id, name: e.target.value });
      const [loopBtn, del] = li.querySelectorAll('.btn');
      loopBtn.onclick = () => act('loopMarker', { id: m.id });
      del.onclick = () => act('markerDelete', { id: m.id });
      ul.appendChild(li);
    }
  }
  $('markersEmpty').hidden = s.markers.length > 0;
  // timeline ticks
  const d = s.duration;
  $('marks').innerHTML = '';
  if (d > 0) for (const m of s.markers) {
    const el = document.createElement('div');
    el.className = 'mk'; el.style.left = `${(m.t / d) * 100}%`; el.title = `${m.name} · ${fmtTime(m.t)}`;
    el.onpointerdown = e => { e.stopPropagation(); act('markerGo', { id: m.id }); };
    $('marks').appendChild(el);
  }
}
let drag = null;
function renderTime() {
  if (!s || tabOnly) return;
  const d = s.duration;
  $('time').textContent = d ? `${fmtTime(s.time)} / ${fmtTime(d)}` : fmtTime(s.time);
  $('prog').style.width = d ? `${Math.min(100, (s.time / d) * 100)}%` : '0';
  const pb = $('playBtn');
  const want = s.paused ? 'play' : 'pause';
  if (pb.dataset.state !== want) { pb.dataset.state = want; pb.innerHTML = icon(want); pb.title = pb.ariaLabel = s.paused ? 'Play' : 'Pause'; }
  let { a, b, on } = s.loop;
  if (drag?.which === 'a') a = drag.t; if (drag?.which === 'b') b = drag.t;
  const has = d > 0 && a != null && b != null;
  $('loopReg').hidden = !has; $('hA').hidden = !has; $('hB').hidden = !has;
  if (has) {
    $('loopReg').style.left = `${(a / d) * 100}%`; $('loopReg').style.width = `${((b - a) / d) * 100}%`;
    $('loopReg').classList.toggle('off', !on);
    $('hA').style.left = `${(a / d) * 100}%`; $('hB').style.left = `${(b / d) * 100}%`;
    // Close together, the flags point away from each other so both letters stay readable.
    $('tl').classList.toggle('near', ((b - a) / d) * $('tl').clientWidth < 18);
  }
  $('tl').setAttribute('aria-valuenow', Math.round(s.time)); $('tl').setAttribute('aria-valuemax', Math.round(d));
  $('tl').setAttribute('aria-valuetext', `${fmtTime(s.time)} of ${fmtTime(d)}`);
}

// ------------------------------------------------------------------ Tab audio
async function startTabAudio() {
  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    const r = await chrome.runtime.sendMessage({ type: 'ps:tabStart', tabId, streamId });
    if (!r?.ok) throw new Error(r?.error || 'failed');
    tabAudioOn = true;
    if (port) act('tabAudio', { on: true }); else enterTabOnly();
    toast('Tab audio on');
  } catch (e) {
    toast(`Couldn’t capture this tab’s audio${/active|invoked|gesture/i.test(String(e)) ? '. Open PlaySpeed from the toolbar and try again.' : '.'}`, 4000);
  }
}
async function stopTabAudio() {
  await chrome.runtime.sendMessage({ type: 'ps:tabStop', tabId }).catch(() => {});
  tabAudioOn = false;
  if (port) act('tabAudio', { on: false });
  if (tabOnly) { tabOnly = false; show('empty'); }
}
function pushTabFx() {
  const ratio = 2 ** ((local.semis + local.cents / 100) / 12) * (440 / local.tuning);
  chrome.runtime.sendMessage({ type: 'ps:tabfx', tabId, fx: { ...local, ratio } }).catch(() => {});
}
async function enterTabOnly() {
  tabOnly = true;
  const st = await chrome.runtime.sendMessage({ type: 'ps:tabState', tabId }).catch(() => null);
  if (st?.fx) local = { ...local, ...Object.fromEntries(Object.entries(st.fx).filter(([k]) => k in local)) };
  show('main');
  document.querySelector('.transport').hidden = true;
  for (const t of ['loop', 'notes']) document.querySelector(`.tabs [data-tab=${t}]`).hidden = true;
  $('speedCtl').hidden = true; document.querySelector('label.line:has(#keepPitch)').hidden = true;
  $('mOff').hidden = true; $('mReset').hidden = true;
  $('mTab').hidden = false;
  $('mTab').innerHTML = `${icon('tab')}<span>Stop tab audio<small>Give the tab its normal sound back</small></span>`;
  renderTabOnly();
}
function renderTabOnly() {
  $('title').textContent = 'Tab audio';
  $('site').textContent = 'Pitch and sound for everything this tab plays';
  if (document.activeElement !== $('semis')) $('semis').value = local.semis;
  $('pitchOut').textContent = fmtSemis(local.semis);
  if (document.activeElement !== $('cents')) $('cents').value = local.cents;
  $('centsOut').textContent = `${local.cents > 0 ? '+' : ''}${local.cents} cents`;
  renderSound(local);
  for (const id of ['fxNote', 'fxNote2']) $(id).hidden = true;
}

// ------------------------------------------------------------------ inputs
const num = id => Number($(id).value);
$('speed').addEventListener('input', () => { $('speedOut').textContent = fmtSpeed(num('speed')); set({ speed: num('speed') }); });
$('presets').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v) set({ speed: Number(v) }); });
$('keepPitch').addEventListener('change', e => set({ keepPitch: e.target.checked }));
$('semis').addEventListener('input', () => { $('pitchOut').textContent = fmtSemis(num('semis')); set({ semis: num('semis') }); });
$('cents').addEventListener('input', () => set({ cents: num('cents') }));
$('eqLow').addEventListener('input', () => set({ eq: { low: num('eqLow') } }));
$('eqMid').addEventListener('input', () => set({ eq: { mid: num('eqMid') } }));
$('eqHigh').addEventListener('input', () => set({ eq: { high: num('eqHigh') } }));
$('vocal').addEventListener('input', () => set({ vocal: num('vocal') / 100 }));
$('volume').addEventListener('input', () => set({ volume: num('volume') / 100 }));
$('tuning').addEventListener('change', () => set({ tuning: num('tuning') }));
document.addEventListener('click', e => {
  const st = e.target.closest('[data-step]');
  if (st) {
    const [k, d] = st.dataset.step.split(':');
    if (k === 'speed') act(Number(d) > 0 ? 'faster' : 'slower');
    else set({ semis: Math.max(-12, Math.min(12, (tabOnly ? local.semis : s.semis) + Number(d))) });
  }
  const nd = e.target.closest('[data-nudge]');
  if (nd && s) {
    const [k, d] = nd.dataset.nudge.split(':');
    const cur = s.loop[k];
    if (cur != null) act('setLoop', { [k]: Math.max(0, cur + Number(d)) });
  }
  const link = e.target.closest('[data-do]');
  if (link?.dataset.do === 'tab') startTabAudio();
  if (link?.dataset.do === 'tabStop') stopTabAudio();
});
// Mouse wheel over a slider changes it one step at a time.
for (const r of document.querySelectorAll('input[type=range]')) {
  r.addEventListener('wheel', e => {
    e.preventDefault();
    const step = Number(r.step) || 1;
    const v = Math.min(Number(r.max), Math.max(Number(r.min), Number(r.value) + (e.deltaY < 0 ? step : -step)));
    if (v === Number(r.value)) return;
    r.value = v;
    r.dispatchEvent(new Event('input', { bubbles: true }));
  }, { passive: false });
}
$('loopOn').addEventListener('change', e => {
  if (s.loop.a == null || s.loop.b == null) act('loopToggle'); else act('setLoop', { on: e.target.checked });
});
$('setA').onclick = () => act('loopA');
$('setB').onclick = () => act('loopB');
$('rampOn').addEventListener('change', e => set({ ramp: { on: e.target.checked } }));
for (const id of ['rampStart', 'rampStep', 'rampTarget']) {
  $(id).addEventListener('change', () => set({ ramp: { start: num('rampStart'), step: num('rampStep'), target: num('rampTarget') } }));
}
const opt = (v, l) => `<option value="${v}">${l}</option>`;
$('rampStart').innerHTML = [0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1].map(v => opt(v, pct(v))).join('');
$('rampStep').innerHTML = [0.01, 0.02, 0.05, 0.1].map(v => opt(v, `+${pct(v)}`)).join('');
$('rampTarget').innerHTML = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 2].map(v => opt(v, pct(v))).join('');
$('tuning').innerHTML = [415, 425, 430, 432, 435, 438, 440, 442, 444, 446, 450, 466].map(v => opt(v, `A = ${v} Hz`)).join('');
$('saveClip').onclick = () => act('clipSave', {});
$('addMarker').onclick = () => act('marker');
$('resetSound').onclick = () => { if (tabOnly) set({ eq: { low: 0, mid: 0, high: 0 }, vocal: 0, volume: 1, tuning: 440 }); else { act('resetSound'); set({ tuning: 440 }); } };
let notesTimer = 0;
$('notes').addEventListener('input', () => { clearTimeout(notesTimer); notesTimer = setTimeout(() => set({ notes: $('notes').value }), 300); });
$('playBtn').onclick = () => act('playPause');
$('closeBtn').onclick = () => act('closePanel');
$('turnOn').onclick = () => act('disableSite', { off: false });

// tabs
const tabs = document.querySelectorAll('.tabs [role=tab]');
function selectTab(name) {
  lastTab = name;
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of document.querySelectorAll('.pane')) p.hidden = p.dataset.pane !== name;
  try { localStorage.setItem('ps-tab', name); } catch {}
  reportHeight();
}
for (const t of tabs) t.addEventListener('click', () => selectTab(t.dataset.tab));
document.querySelector('.tabs').addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const list = [...tabs].filter(t => !t.hidden);
  const i = list.findIndex(t => t.getAttribute('aria-selected') === 'true');
  const n = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
  selectTab(n.dataset.tab); n.focus();
});
try { const t = localStorage.getItem('ps-tab'); if (t && t !== 'notes') selectTab(t); } catch {}

// timeline: click/drag to seek, drag A/B handles, arrows to skip
function tAt(x) {
  const r = $('tl').getBoundingClientRect();
  return Math.max(0, Math.min(1, (x - r.left) / r.width)) * (s?.duration || 0);
}
$('tl').addEventListener('pointerdown', e => {
  if (!s?.duration) return;
  const h = e.target.closest('.handle');
  drag = { which: h ? (h.id === 'hA' ? 'a' : 'b') : 'seek', t: tAt(e.clientX) };
  $('tl').setPointerCapture(e.pointerId);
  if (drag.which === 'seek') { act('seek', { t: drag.t }); s.time = drag.t; }
  renderTime();
});
$('tl').addEventListener('pointermove', e => {
  if (!drag) return;
  drag.t = tAt(e.clientX);
  if (drag.which === 'seek') { s.time = drag.t; act('seek', { t: drag.t }); }
  renderTime();
});
$('tl').addEventListener('pointerup', () => {
  if (!drag) return;
  if (drag.which !== 'seek') act('setLoop', { [drag.which]: drag.t });
  drag = null;
});
$('tl').addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); act('skip', { by: e.key === 'ArrowLeft' ? -5 : 5 }); }
  if (e.key === ' ') { e.preventDefault(); act('playPause'); }
});

// menu
const menu = $('menu');
$('menuBtn').addEventListener('click', e => { e.stopPropagation(); menu.classList.toggle('open'); if (menu.classList.contains('open')) menu.querySelector('.item:not([hidden])')?.focus(); reportHeight(); });
document.addEventListener('click', e => { if (!menu.contains(e.target) && e.target !== $('menuBtn')) menu.classList.remove('open'); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (menu.classList.contains('open')) menu.classList.remove('open'); else if (EMBED === '1') act('closePanel'); }
});
const close = () => { if (!EMBED) window.close(); };
$('mReset').onclick = () => { act('resetAll'); menu.classList.remove('open'); };
$('mTab').onclick = () => { menu.classList.remove('open'); if (tabAudioOn || s?.tabAudio) stopTabAudio(); else startTabAudio(); };
const openPage = page => chrome.tabs?.create ? chrome.tabs.create({ url: chrome.runtime.getURL(page) }) : chrome.runtime.sendMessage({ type: 'ps:open', page });
$('mFile').onclick = $('openFile2').onclick = () => { openPage('pages/player.html'); close(); };
$('tabAudio2').onclick = () => startTabAudio();
$('mOff').onclick = () => { act('disableSite', { off: true }); menu.classList.remove('open'); };
$('mKeys').onclick = () => { openPage('pages/options.html#keys'); close(); };
$('mSettings').onclick = () => { chrome.runtime.openOptionsPage(); close(); };
$('mFile').hidden = EMBED === 'player';

// In-page panel: tell the content script how tall the content is.
let lastH = 0;
function reportHeight() {
  if (EMBED !== '1') return;
  requestAnimationFrame(() => {
    let h = Math.ceil(document.body.getBoundingClientRect().height);
    if (menu.classList.contains('open')) h = Math.max(h, menu.offsetTop + menu.offsetHeight + 8);
    if (Math.abs(h - lastH) > 1) { lastH = h; send({ cmd: 'height', h }); }
  });
}
if (EMBED === '1') new ResizeObserver(reportHeight).observe(document.body);

globalThis.psPanel = { get state() { return s; }, selectTab };
connect();
