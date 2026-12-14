// Recorder page: camera recordings in every browser, and screen recordings in browsers
// without offscreen documents (Firefox, Safari), where the screen picker needs a click here.
import { hydrateIcons } from './icons.js';
import { hostRecorder } from '../lib/recorder-host.js';
import { formatDuration, sleep } from '../lib/util.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const rid = new URLSearchParams(location.search).get('rid');
const opts = await chrome.runtime.sendMessage({ type: 'recorder-opts', rid });
const report = state => chrome.runtime.sendMessage({ type: 'recorder-page-state', rid, state }).catch(() => {});

let current = 'idle';
const { rec, prepare } = hostRecorder(st => {
  current = st.state;
  $('time').textContent = formatDuration(st.elapsed);
  $('dot').classList.toggle('paused', st.state === 'paused');
  $('pause').lastChild.nodeValue = st.state === 'paused' ? ' Resume' : ' Pause';
  if (st.state === 'saving') { $('stop').disabled = $('pause').disabled = $('cancel').disabled = true; $('stop').lastChild.nodeValue = ' Saving…'; }
});

function fail(text) { $('err').textContent = text; $('err').hidden = false; }

if (!opts) {
  document.title = 'RecordScreen';
  $('lead').textContent = 'This recording has ended.';
  $('sub').textContent = 'You can close this window.';
  $('go').hidden = true; $('cancel').textContent = 'Close';
  $('cancel').onclick = () => window.close();
  await new Promise(() => {}); // nothing more to do on this page
}

const camera = opts.mode === 'camera';
document.title = camera ? 'Camera recording · RecordScreen' : 'Screen recording · RecordScreen';
if (camera) {
  $('ill').replaceChildren(); $('ill').dataset.icon = 'camera'; hydrateIcons($('placeholder'));
  $('lead').textContent = 'Starting your camera…';
  $('sub').textContent = 'Allow camera and microphone access when asked.';
  $('go').textContent = 'Start recording';
}

async function doPrepare() {
  $('go').disabled = true; $('err').hidden = true;
  const res = await prepare(opts);
  if (!res.ok) {
    $('go').disabled = false;
    if (res.error === 'denied') fail(camera ? 'Camera access was blocked. Allow it from the camera icon in the address bar, then try again.' : 'Nothing was shared. Click the button to choose again.');
    else fail(res.error);
    return false;
  }
  if (res.warning === 'micBlocked') fail('Microphone access was blocked, so this recording has no narration.');
  const v = $('preview');
  v.srcObject = new MediaStream(rec.stream.getVideoTracks());
  v.classList.toggle('mirror', camera && !!opts.settings.mirrorCamera);
  v.hidden = false; $('placeholder').hidden = true;
  await v.play().catch(() => {});
  return true;
}

async function begin() {
  if (current !== 'ready' && !(await doPrepare())) return;
  $('go').hidden = true;
  report('countdown');
  const n = opts.settings.countdown || 0;
  $('count').hidden = !n;
  for (let i = n; i > 0; i--) { $('count').textContent = i; await sleep(1000); if (current !== 'ready') return; }
  $('count').hidden = true;
  const r = rec.go();
  if (!r.ok) return fail(r.error);
  report('recording');
  $('stop').hidden = $('pause').hidden = $('dot').hidden = $('time').hidden = false;
  // Screen recordings: this window isn't what's being recorded; keep it small and out of the way.
  if (!camera) chrome.windows?.getCurrent().then(w => chrome.windows.update(w.id, { state: 'minimized' })).catch(() => {});
}

$('go').onclick = begin;
$('stop').onclick = () => rec.stop();
$('pause').onclick = () => (current === 'paused' ? rec.resume() : rec.pause());
$('cancel').onclick = async () => {
  if ((current === 'recording' || current === 'paused') && !confirm('Discard this recording?')) return;
  await rec.cancel(); report('closed'); window.close();
};
addEventListener('beforeunload', e => { if (current === 'recording' || current === 'paused') e.preventDefault(); });
addEventListener('pagehide', () => { if (current === 'ready' || current === 'idle') report('closed'); });

if (camera) { if (await doPrepare()) $('go').disabled = false; }
else $('go').disabled = false;
