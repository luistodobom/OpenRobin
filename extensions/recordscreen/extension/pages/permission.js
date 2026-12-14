// Asks for microphone/camera access for the extension. Chrome can't show this prompt in the
// popup or in the offscreen recorder, so it is asked once here; the grant then covers both.
import { icon } from './icons.js';
import { BROWSER_NAME, IS_CHROME } from '../lib/platform.js';

const $ = id => document.getElementById(id);
const need = (new URLSearchParams(location.search).get('need') || 'microphone').split(',');
const mic = need.includes('microphone'), cam = need.includes('camera');
const what = mic && cam ? 'microphone and camera' : cam ? 'camera' : 'microphone';
$('ill').innerHTML = (mic ? icon('mic') : '') + (cam ? icon('camera') : '');
$('title').textContent = `Allow RecordScreen to use your ${what}`;
document.title = `Allow ${what} · RecordScreen`;

async function ask() {
  $('err').hidden = true;
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: mic, video: cam });
    st.getTracks().forEach(t => t.stop());
    $('allow').disabled = true;
    $('title').textContent = 'Thanks! Starting your recording…';
    await chrome.runtime.sendMessage({ type: 'permission-granted' });
  } catch (e) {
    $('err').hidden = false;
    $('err').textContent = e.name === 'NotAllowedError'
      ? `${BROWSER_NAME} blocked the ${what}. ${IS_CHROME ? 'Click the icon at the right of the address bar (or the tune icon at its left) to allow it, then click Allow again.' : 'Allow it from the address bar, then click Allow again.'}`
      : e.name === 'NotFoundError' ? `No ${what} was found. Connect one, or record without it.` : `Couldn’t use the ${what}: ${e.message || e.name}`;
  }
}
$('allow').onclick = ask;
$('skip').onclick = async () => {
  const { pendingStart } = await chrome.storage.session.get('pendingStart');
  if (pendingStart) await chrome.storage.session.set({ pendingStart: { ...pendingStart, mic: mic ? false : pendingStart.mic, camera: cam ? false : pendingStart.camera } });
  await chrome.runtime.sendMessage({ type: 'permission-granted' });
};
ask(); // Chrome shows its prompt straight away; the button is there if it was dismissed
