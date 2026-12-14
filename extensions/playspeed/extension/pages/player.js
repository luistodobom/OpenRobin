// Local file player. The media is played from a blob: URL in this page, so everything works,
// including pitch and sound (no site restrictions). The content script (content/agent.js) is
// loaded here too and the panel is embedded on the right.
import { hydrateIcons } from './icons.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const media = $('media');
const tab = await chrome.tabs.getCurrent();
globalThis.psTabId = tab?.id;
globalThis.psFocusPanel = () => $('side').querySelector('iframe')?.focus();

let url = null;
function load(file) {
  if (!file) return;
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(file);
  globalThis.psPlayerKey = `file:${file.name}:${file.size}`;
  globalThis.psPlayerTitle = file.name.replace(/\.[^.]+$/, '');
  document.title = `${globalThis.psPlayerTitle} · PlaySpeed`;
  $('fname').textContent = file.name;
  const audio = file.type.startsWith('audio/') || /\.(mp3|m4a|wav|flac|ogg|opus|aac)$/i.test(file.name);
  media.classList.toggle('audio', audio);
  media.hidden = false;
  $('drop').hidden = true;
  media.src = url;
  media.play().catch(() => {});
}
$('openBtn').onclick = $('chooseBtn').onclick = () => $('file').click();
$('file').onchange = e => load(e.target.files[0]);
const stage = $('stage');
stage.addEventListener('dragover', e => { e.preventDefault(); stage.classList.add('over'); });
stage.addEventListener('dragleave', () => stage.classList.remove('over'));
stage.addEventListener('drop', e => { e.preventDefault(); stage.classList.remove('over'); load(e.dataTransfer.files[0]); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); load(e.dataTransfer.files[0]); });

// The agent must exist before the panel connects to it.
await import('../content/agent.js');
const frame = document.createElement('iframe');
frame.src = `panel.html?embed=player&tab=${tab?.id}`;
frame.title = 'PlaySpeed';
$('side').appendChild(frame);
globalThis.psLoad = load; // test hook
