// The camera bubble shown on the recorded page (an extension frame, so camera access belongs
// to RecordScreen and the website never sees the camera).
import { getSettings } from '../lib/settings.js';
const v = document.getElementById('v'), msg = document.getElementById('msg');
const mirror = new URLSearchParams(location.search).get('mirror') !== '0';
v.classList.toggle('mirror', mirror);
try {
  const s = await getSettings();
  const st = await navigator.mediaDevices.getUserMedia({ video: { deviceId: s.cameraDeviceId ? { ideal: s.cameraDeviceId } : undefined, width: { ideal: 640 }, height: { ideal: 640 } } });
  v.srcObject = st;
  addEventListener('pagehide', () => st.getTracks().forEach(t => t.stop()));
} catch (e) {
  msg.hidden = false;
  msg.textContent = e.name === 'NotAllowedError' ? 'Camera blocked' : 'No camera';
}
