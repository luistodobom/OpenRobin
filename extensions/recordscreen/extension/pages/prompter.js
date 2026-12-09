// Teleprompter: a small window that scrolls your script at an adjustable speed. The script is
// kept in local storage on this device; speed and size are settings.
import { hydrateIcons, icon } from './icons.js';
import { getSettings, setSettings } from '../lib/settings.js';
hydrateIcons();
const $ = id => document.getElementById(id);
const s = await getSettings();
const { prompterScript = '' } = await chrome.storage.local.get('prompterScript');
$('script').value = prompterScript;
$('speed').value = s.prompterSpeed; $('size').value = s.prompterFontSize;
$('script').addEventListener('input', () => chrome.storage.local.set({ prompterScript: $('script').value }));
$('speed').onchange = () => setSettings({ prompterSpeed: Number($('speed').value) });
const applySize = () => { $('text').style.fontSize = `${$('size').value}px`; };
$('size').oninput = applySize; $('size').onchange = () => setSettings({ prompterFontSize: Number($('size').value) });
applySize();

let running = false, last = 0, pos = 0;
function reading(on) {
  $('script').hidden = on; $('read').hidden = !on;
  if (on) { $('text').textContent = $('script').value || 'Your script is empty. Click “Edit script” to add it.'; }
}
function setRunning(on) {
  running = on;
  $('toggle').innerHTML = `${icon(on ? 'pause' : 'play')} ${on ? 'Pause' : pos ? 'Resume' : 'Start'}`;
  if (on) { reading(true); last = performance.now(); requestAnimationFrame(step); }
}
function step(now) {
  if (!running) return;
  const dt = (now - last) / 1000; last = now;
  pos += dt * Number($('speed').value) * 12;
  const r = $('read');
  r.scrollTop = pos;
  if (r.scrollTop + r.clientHeight >= r.scrollHeight - 1) return setRunning(false);
  requestAnimationFrame(step);
}
$('toggle').onclick = () => setRunning(!running);
$('edit').onclick = () => { setRunning(false); pos = 0; $('read').scrollTop = 0; reading(false); $('toggle').innerHTML = `${icon('play')} Start`; $('script').focus(); };
$('read').addEventListener('wheel', e => { pos = Math.max(0, pos + e.deltaY); $('read').scrollTop = pos; });
addEventListener('keydown', e => { if (e.key === ' ' && e.target !== $('script')) { e.preventDefault(); setRunning(!running); } });
