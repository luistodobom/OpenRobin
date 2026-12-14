// Teleprompter: a small window that scrolls your script at an adjustable speed. The script is
// kept in local storage on this device; speed and size are settings.
import { hydrateIcons, icon } from './icons.js';
import { getSettings, setSettings } from '../lib/settings.js';
import { CHANNEL } from '../lib/prompter-mask.js';
hydrateIcons();
const $ = id => document.getElementById(id);
const s = await getSettings();
const { prompterScript = '' } = await chrome.storage.local.get('prompterScript');
$('script').value = prompterScript;
$('speed').value = s.prompterSpeed; $('size').value = s.prompterFontSize;
$('script').addEventListener('input', () => chrome.storage.local.set({ prompterScript: $('script').value }));
$('speed').onchange = () => setSettings({ prompterSpeed: Number($('speed').value) });

let running = false, last = 0, pos = 0, raf = 0;
const read = $('read');
const end = () => Math.max(0, read.scrollHeight - read.clientHeight);
const atEnd = () => !read.hidden && pos >= end() - 1;

function scrollTo(y) { pos = Math.max(0, Math.min(end(), y)); read.scrollTop = pos; }
function paint() {
  $('toggle').innerHTML = `${icon(running ? 'pause' : 'play')} ${running ? 'Pause' : pos > 0 ? 'Resume' : 'Start'}`;
  $('toggle').disabled = !running && atEnd();
  $('edit').hidden = read.hidden;
  $('restart').hidden = !(pos > 0);
}
function reading(on) {
  $('script').hidden = on; $('stage').hidden = read.hidden = !on;
  if (on) $('text').textContent = $('script').value || 'Your script is empty. Click “Edit script” to add it.';
}
function setRunning(on) {
  cancelAnimationFrame(raf);
  if (on && read.hidden) { reading(true); scrollTo(pos); } // back from editing: same place
  running = on && !atEnd();
  last = 0;
  if (running) raf = requestAnimationFrame(step);
  paint();
}
function step(now) {
  // No frames arrive while the window is covered or minimized: carry on from the same line
  // afterwards instead of jumping ahead.
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
  last = now;
  scrollTo(pos + dt * Number($('speed').value) * 12);
  if (atEnd()) return setRunning(false);
  raf = requestAnimationFrame(step);
}
const applySize = () => {
  const at = end() ? pos / end() : 0;
  $('stage').style.fontSize = `${$('size').value}px`;
  if (!read.hidden) scrollTo(at * end()); // keep the place in the script
};
$('size').oninput = applySize; $('size').onchange = () => setSettings({ prompterFontSize: Number($('size').value) });
applySize();

$('toggle').onclick = () => setRunning(!running);
$('restart').onclick = () => { const on = running; setRunning(false); pos = 0; read.scrollTop = 0; setRunning(on); };
$('edit').onclick = () => { setRunning(false); reading(false); paint(); $('script').focus(); };
read.addEventListener('wheel', e => { scrollTo(pos + e.deltaY); paint(); });
addEventListener('resize', () => { if (!read.hidden) { scrollTo(pos); paint(); } });
// Space plays and pauses, whatever button has the focus. Keyup is cancelled too: that is what
// clicks a focused button, which would toggle a second time.
addEventListener('keydown', e => {
  if (e.key !== ' ' || e.target === $('script')) return;
  e.preventDefault();
  if (!e.repeat) setRunning(!running);
});
addEventListener('keyup', e => { if (e.key === ' ' && e.target !== $('script')) e.preventDefault(); });
paint();

// ------------------------------------------------- staying out of screen recordings
// The recorder (lib/prompter-mask.js) needs to know where this window is, all the time.
const ch = new BroadcastChannel(CHANNEL);
const tell = (type, extra = {}) => ch.postMessage({ to: 'recorder', type, ...extra });
let sent = '';
function report(force) {
  const rect = document.hidden ? null : { x: screenX, y: screenY, w: outerWidth, h: outerHeight };
  const key = JSON.stringify(rect);
  if (key === sent && !force) return;
  sent = key;
  tell('rect', { rect, screen: { w: screen.width, h: screen.height } });
}
// Where the marks are in the window, in screen points: A from its top left, B from its bottom right.
let marksOn = false, marksSent = '';
function marks() {
  if (!marksOn) return;
  let z = outerWidth / innerWidth; if (Math.abs(z - 1) < 0.06) z = 1; // page zoom; else window borders
  document.body.style.setProperty('--z', z);
  const side = (outerWidth - innerWidth * z) / 2, top = outerHeight - innerHeight * z - side;
  const a = $('markA').getBoundingClientRect(), b = $('markB').getBoundingClientRect();
  const m = {
    a: { x: side + (a.x + a.width / 2) * z, y: top + (a.y + a.height / 2) * z },
    b: { x: side + (innerWidth - b.x - b.width / 2) * z, y: side + (innerHeight - b.y - b.height / 2) * z },
  };
  const key = JSON.stringify(m);
  if (key !== marksSent) { marksSent = key; tell('marks', { marks: m }); }
}
setInterval(() => { report(); marks(); }, 30);
document.addEventListener('visibilitychange', () => report());
addEventListener('pagehide', () => tell('rect', { rect: null }));

const wait = ms => new Promise(r => setTimeout(r, ms));
const move = async patch => chrome.windows.update((await chrome.windows.getCurrent()).id, patch);
let home = null;
const COMMANDS = {
  where: () => report(true),
  status: ({ text, ok, marks: on }) => {
    $('statusRow').hidden = !text;
    marksOn = !!on; marksSent = ''; $('markA').hidden = $('markB').hidden = !on; marks();
    $('status').textContent = text ? `Teleprompter: ${text[0].toLowerCase()}${text.slice(1)}` : ''; $('status').classList.toggle('bad', !ok);
  },
  front: () => move({ focused: true }),
  flash: ({ on }) => { $('flash').hidden = !on; },
  // Uncover what's behind the window for a moment: next to it if there's room, else minimized.
  async aside() {
    const gap = 80, w = outerWidth, h = outerHeight;
    home = { left: screenX, top: screenY };
    const L = screen.availLeft ?? 0, T = screen.availTop ?? 0, R = L + screen.availWidth, B = T + screen.availHeight;
    const spot = home.left + w + gap + w <= R ? { left: home.left + w + gap }
      : home.left - gap - w >= L ? { left: home.left - gap - w }
      : home.top + h + gap + h <= B ? { top: home.top + h + gap }
      : home.top - gap - h >= T ? { top: home.top - gap - h } : null;
    await move(spot ? { ...home, ...spot } : { state: 'minimized' });
    home.minimized = !spot;
    await wait(spot ? 60 : 600);
    report();
  },
  async back() {
    if (!home) return;
    if (home.minimized) await move({ state: 'normal', focused: true });
    else await move({ left: home.left, top: home.top });
    home = null;
    await wait(60);
    report();
  },
};
ch.onmessage = async ({ data: m }) => {
  if (m.to !== 'prompter') return;
  try { await COMMANDS[m.cmd]?.(m); } finally { if (m.cmd !== 'where' && m.cmd !== 'status') tell('done'); }
};
tell('hello');
report(true);
