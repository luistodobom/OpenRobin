// Video recording of a device.
//
// Chrome: the user shares this tab ("preferCurrentTab") and the recording is cropped to the
// device with region capture (CropTarget). Firefox and Safari can't crop a shared tab, so the
// user picks a window or screen and that is recorded as is.
// Formats: WebM or MP4 through MediaRecorder (whichever the browser can encode), or GIF,
// encoded frame by frame while recording (lib/gif.js). Optional microphone and a camera
// bubble on the device (part of the picture, so it's recorded too).
import { GifEncoder } from '../lib/gif.js';

const MIMES = {
  webm: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
  mp4: ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4'],
};
export function supportedMime(fmt) {
  const list = fmt === 'mp4' ? MIMES.mp4 : fmt === 'webm' ? MIMES.webm : [...MIMES.webm, ...MIMES.mp4];
  return list.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || '';
}

export class Recorder {
  constructor(o) { this.o = o; this.inst = null; o.stopBtn.onclick = () => this.stop(); }
  get active() { return !!this.inst; }

  async start(inst) {
    if (this.inst) return;
    const S = this.o.settings();
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30, displaySurface: 'browser' }, audio: false,
        preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude',
      });
    } catch (e) {
      if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') this.o.toast('Recording isn’t available here');
      return;
    }
    this.inst = inst;
    const track = stream.getVideoTracks()[0];
    this.streams = [stream];
    let cropped = false;
    if (globalThis.CropTarget && track.cropTo && track.getSettings?.().displaySurface === 'browser') {
      try { await track.cropTo(await CropTarget.fromElement(inst.body)); cropped = true; } catch {}
    }
    if (S.camera) {
      const cam = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 480, facingMode: 'user' } }).catch(() => null);
      if (cam) { this.streams.push(cam); this.addCamera(inst, cam); }
      else this.o.toast('Camera not available');
    }
    let mic = null;
    if (S.mic) {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch(() => null);
      if (mic) this.streams.push(mic); else this.o.toast('Microphone not available');
    }
    track.addEventListener('ended', () => this.stop());

    const fmt = S.videoFormat === 'gif' ? 'gif' : S.videoFormat;
    this.started = performance.now();
    if (fmt === 'gif') this.startGif(track);
    else {
      const mime = supportedMime(fmt) || supportedMime('auto');
      const out = new MediaStream([track, ...(mic ? mic.getAudioTracks() : [])]);
      this.chunks = [];
      this.mr = new MediaRecorder(out, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : {});
      this.mime = this.mr.mimeType || mime || 'video/webm';
      this.mr.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
      this.mr.start(1000);
    }
    this.o.what.textContent = `${inst.dev.name}${cropped ? '' : ' · whole window'}${fmt === 'gif' ? ' · GIF' : ''}`;
    this.o.bar.hidden = false;
    this.timer = setInterval(() => this.paintTime(), 500);
    this.paintTime();
    this.o.onState(inst);
  }

  paintTime() {
    const s = Math.floor((performance.now() - this.started) / 1000);
    this.o.time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  startGif(track) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true;
    v.srcObject = new MediaStream([track]);
    v.play().catch(() => {});
    this.gifVideo = v;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d', { willReadFrequently: true });
    let enc = null, last = 0;
    const MAXW = 480, STEP = 100;
    const grab = () => {
      if (!this.gifVideo) return;
      const t = performance.now();
      if (v.videoWidth && v.readyState >= 2) {
        if (!enc) {
          const s = Math.min(1, MAXW / v.videoWidth);
          c.width = Math.round(v.videoWidth * s) & ~1; c.height = Math.round(v.videoHeight * s) & ~1;
          enc = this.gif = new GifEncoder(c.width, c.height);
        } else if (last) this.gifDelays.push(t - last);
        ctx.drawImage(v, 0, 0, c.width, c.height);
        this.gifFrames.push(ctx.getImageData(0, 0, c.width, c.height).data);
        // Encode the previous frame now that its duration is known.
        if (this.gifFrames.length > 1) enc.addFrame(this.gifFrames.shift(), this.gifDelays.shift());
        last = t;
      }
      this.gifTimer = setTimeout(grab, Math.max(10, STEP - (performance.now() - t)));
    };
    this.gifFrames = []; this.gifDelays = [];
    grab();
  }

  addCamera(inst, cam) {
    const v = document.createElement('video');
    v.className = 'cam'; v.muted = true; v.playsInline = true; v.autoplay = true;
    v.srcObject = cam;
    inst.body.appendChild(v);
    this.cam = v;
    // Drag the bubble anywhere on the device.
    v.addEventListener('pointerdown', e => {
      e.preventDefault();
      const s = inst.scale || 1, r0 = { x: v.offsetLeft, y: v.offsetTop }, p0 = { x: e.clientX, y: e.clientY };
      v.setPointerCapture(e.pointerId);
      const move = ev => {
        v.style.left = `${r0.x + (ev.clientX - p0.x) / s}px`; v.style.top = `${r0.y + (ev.clientY - p0.y) / s}px`;
        v.style.right = v.style.bottom = 'auto';
      };
      v.addEventListener('pointermove', move);
      v.addEventListener('pointerup', () => v.removeEventListener('pointermove', move), { once: true });
    });
  }

  async stop() {
    if (!this.inst) return;
    const inst = this.inst;
    this.inst = null;
    clearInterval(this.timer);
    this.o.bar.hidden = true;
    let blob, ext;
    if (this.mr) {
      const mr = this.mr; this.mr = null;
      if (mr.state !== 'inactive') { await new Promise(r => { mr.onstop = r; mr.stop(); }); }
      blob = new Blob(this.chunks, { type: this.mime.split(';')[0] });
      ext = this.mime.includes('mp4') ? 'mp4' : 'webm';
    } else if (this.gifVideo) {
      clearTimeout(this.gifTimer);
      this.gifVideo = null;
      if (this.gif && this.gifFrames.length) this.gif.addFrame(this.gifFrames.shift(), 100);
      blob = this.gif?.frames ? this.gif.finish() : null;
      ext = 'gif';
      this.gif = null;
    }
    for (const s of this.streams || []) s.getTracks().forEach(t => t.stop());
    this.streams = [];
    this.cam?.remove(); this.cam = null;
    this.o.onState(null);
    if (blob?.size) {
      this.o.download(blob, this.o.filename(inst.dev.name, ext));
      this.o.toast('Recording saved');
    }
    this.lastBlob = blob; // for tests
  }
}
