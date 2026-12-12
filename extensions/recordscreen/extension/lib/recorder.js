// The recording engine. Runs in a document (Chrome's offscreen document, or the recorder
// window/tab in pages/recorder.html), never in the service worker, which has no media APIs.
//
//   prepare(opts)  get the streams (tab / screen picker / camera, microphone, camera overlay)
//   go()           start MediaRecorder (after the countdown)
//   pause(), resume(), stop() → recording metadata, cancel()
//
// Output is written to IndexedDB in 1-second chunks while recording (crash-safe), then
// assembled into one Blob when the recording stops.
import { putChunk, takeChunks, putRecording, deleteRecording } from './db.js';
import { fixWebmDuration } from './webm-duration.js';
import { MP4_TYPE, WEBM_TYPE, IS_CHROME } from './platform.js';
import { PrompterMask } from './prompter-mask.js';
import { QUALITY } from './settings.js';
import { sleep } from './util.js';

const CAMERA_SIZE = { small: 0.16, medium: 0.22, large: 0.3 }; // diameter as a share of the frame height

export class Recorder {
  constructor(onState) {
    this.onState = onState || (() => {});
    this.state = 'idle';
    this.streams = [];
    this.timers = [];
  }

  /** Elapsed recorded time in seconds (excludes pauses). */
  get elapsed() {
    if (!this.startedAt) return 0;
    const now = this.state === 'paused' ? this.pausedAt : performance.now();
    return Math.max(0, (now - this.startedAt - this.pausedTotal) / 1000);
  }

  emit(extra = {}) { this.onState({ state: this.state, elapsed: this.elapsed, rid: this.opts?.rid, ...extra }); }

  async prepare(opts) {
    this.opts = opts;
    const s = opts.settings;
    const fps = s.fps || 30;
    this.state = 'preparing';
    let video, sourceAudio = null;
    try {
      if (opts.mode === 'tab') {
        const c = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: opts.tabStreamId } };
        const st = await navigator.mediaDevices.getUserMedia({
          video: opts.tabSize ? { mandatory: { ...c.mandatory, minWidth: opts.tabSize.w, maxWidth: opts.tabSize.w, minHeight: opts.tabSize.h, maxHeight: opts.tabSize.h, maxFrameRate: fps } } : c,
          audio: opts.audio ? c : false,
        });
        this.streams.push(st);
        video = st.getVideoTracks()[0];
        sourceAudio = st.getAudioTracks()[0] || null;
      } else if (opts.mode === 'screen') {
        const st = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: fps }, width: { max: 3840 }, height: { max: 2160 } },
          audio: opts.audio ? { suppressLocalAudioPlayback: false } : false,
          systemAudio: opts.audio ? 'include' : 'exclude',
          surfaceSwitching: 'include',
          selfBrowserSurface: 'exclude',
          monitorTypeSurfaces: 'include',
        });
        this.streams.push(st);
        video = st.getVideoTracks()[0];
        sourceAudio = st.getAudioTracks()[0] || null;
      } else { // camera only
        const st = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(s, 1920, 1080) });
        this.streams.push(st);
        video = st.getVideoTracks()[0];
      }
      // The user can end screen sharing from the browser's own "Stop sharing" bar.
      video.addEventListener('ended', () => { if (this.state === 'recording' || this.state === 'paused' || this.state === 'ready') this.stop().catch(() => {}); });

      let mic = null;
      if (opts.mic) {
        try {
          const st = await navigator.mediaDevices.getUserMedia({ audio: {
            deviceId: s.micDeviceId ? { ideal: s.micDeviceId } : undefined,
            noiseSuppression: !!s.noiseSuppression, echoCancellation: true, autoGainControl: true,
          } });
          this.streams.push(st); mic = st.getAudioTracks()[0];
        } catch (e) { this.warning = 'micBlocked'; this.micError = e.name; }
      }

      // Audio: mix the sources. Tab audio captured with tabCapture is muted in the tab, so it is
      // also played back here for the user to hear.
      const audioTracks = [];
      if (sourceAudio || mic) {
        this.ctx = new AudioContext();
        const dest = this.ctx.createMediaStreamDestination();
        if (sourceAudio) {
          const n = this.ctx.createMediaStreamSource(new MediaStream([sourceAudio]));
          n.connect(dest);
          if (opts.mode === 'tab') n.connect(this.ctx.destination);
        }
        if (mic) this.ctx.createMediaStreamSource(new MediaStream([mic])).connect(dest);
        audioTracks.push(dest.stream.getAudioTracks()[0]);
      }

      // Video: the camera is composited into screen recordings (in tab recordings the camera
      // bubble is part of the page itself).
      let outVideo = video;
      if (opts.mode === 'screen') {
        let cam = null;
        if (opts.camera) {
          try { cam = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(s, 640, 480) }); this.streams.push(cam); }
          catch { this.warning = 'cameraBlocked'; }
        }
        const mask = await this.prompterMask(video, s);
        if (cam || mask) outVideo = await this.composite(video, cam, mask, s);
      }
      const vs = outVideo.getSettings();
      this.width = vs.width || video.getSettings().width || 1280;
      this.height = vs.height || video.getSettings().height || 720;
      this.stream = new MediaStream([outVideo, ...audioTracks]);
      this.thumbSource = outVideo;
      this.state = 'ready';
      this.emit();
      return { ok: true, width: this.width, height: this.height, warning: this.warning, hasAudio: audioTracks.length > 0 };
    } catch (e) {
      this.release();
      this.state = 'idle';
      return { ok: false, error: e.name === 'NotAllowedError' ? 'denied' : (e.message || e.name) };
    }
  }

  /** The teleprompter's mask, when hiding it is on and a whole screen is being recorded. */
  async prompterMask(video, s) {
    if (!IS_CHROME) return null;
    const m = this.mask = new PrompterMask();
    if (video.getSettings().displaySurface !== 'monitor') { m.setStatus('Not part of this recording'); return null; }
    if (s.hidePrompter) return m;
    m.setStatus('Visible in this recording. You can hide it in Settings', false);
    return null;
  }

  async composite(screen, cam, mask, s) {
    const sv = await playing(screen), cv = cam && await playing(cam.getVideoTracks()[0]);
    const { width: w, height: h } = screen.getSettings();
    const canvas = document.createElement('canvas');
    canvas.width = w || 1920; canvas.height = h || 1080;
    const g = canvas.getContext('2d', { alpha: false });
    const draw = () => {
      const W = canvas.width, H = canvas.height;
      if (sv.videoWidth && (sv.videoWidth !== W || sv.videoHeight !== H)) { canvas.width = sv.videoWidth; canvas.height = sv.videoHeight; return; }
      g.drawImage(sv, 0, 0, W, H);
      mask?.apply(g, canvas);
      if (!cv) return;
      const d = Math.round(H * (CAMERA_SIZE[s.cameraSize] || 0.22));
      const m = Math.round(H * 0.03);
      const [vert, horiz] = (s.cameraCorner || 'bottom-left').split('-');
      const x = horiz === 'left' ? m : W - d - m, y = vert === 'top' ? m : H - d - m;
      const cw = cv.videoWidth || 1, ch = cv.videoHeight || 1, side = Math.min(cw, ch);
      g.save();
      g.beginPath();
      if (s.cameraShape === 'rounded') g.roundRect(x, y, d, d, d * 0.12); else g.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
      g.clip();
      if (s.mirrorCamera) { g.translate(x + d, y); g.scale(-1, 1); g.drawImage(cv, (cw - side) / 2, (ch - side) / 2, side, side, 0, 0, d, d); }
      else g.drawImage(cv, (cw - side) / 2, (ch - side) / 2, side, side, x, y, d, d);
      g.restore();
    };
    draw();
    // Offscreen documents never paint, so requestAnimationFrame doesn't run there; a timer does.
    this.timers.push(setInterval(draw, 1000 / (s.fps || 30)));
    this.compositeVideos = [sv, cv].filter(Boolean);
    if (mask) await mask.start(sv);
    return canvas.captureStream(s.fps || 30).getVideoTracks()[0];
  }

  go() {
    if (this.state !== 'ready') return { ok: false, error: 'not ready' };
    const s = this.opts.settings;
    const wantMp4 = s.format === 'mp4' || (s.format === 'auto' && MP4_TYPE);
    const mimeType = (wantMp4 && MP4_TYPE) || WEBM_TYPE || MP4_TYPE;
    const px = this.width * this.height;
    const bps = Math.min(40e6, Math.max(1.5e6, (QUALITY[s.quality] || QUALITY.high).bps * px / (1920 * 1080)));
    this.mime = mimeType;
    this.mr = new MediaRecorder(this.stream, { mimeType, videoBitsPerSecond: bps, audioBitsPerSecond: 128000, videoKeyFrameIntervalDuration: 1000 });
    this.seq = 0;
    this.pending = Promise.resolve();
    this.mr.ondataavailable = e => {
      if (!e.data.size) return;
      const seq = this.seq++;
      this.bytes = (this.bytes || 0) + e.data.size;
      this.pending = this.pending.then(() => putChunk(this.opts.rid, seq, e.data)).catch(err => { this.writeError = err; });
    };
    this.mr.start(1000);
    this.startedAt = performance.now();
    this.pausedTotal = 0;
    this.state = 'recording';
    this.timers.push(setInterval(() => this.emit({ bytes: this.bytes || 0 }), 500));
    // Thumbnail from the first second of video.
    this.thumbPromise = sleep(900).then(() => grabThumb(this.thumbSource)).catch(() => null);
    this.emit();
    return { ok: true, mime: mimeType };
  }

  pause() {
    if (this.state !== 'recording') return;
    this.mr.pause(); this.pausedAt = performance.now(); this.state = 'paused'; this.emit();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.mr.resume(); this.pausedTotal += performance.now() - this.pausedAt; this.state = 'recording'; this.emit();
  }

  /** Stops and saves. Resolves with the stored recording's metadata. */
  async stop() {
    if (this.stopping) return this.stopping;
    if (this.state === 'ready' || this.state === 'preparing') { await this.cancel(); return null; }
    if (!this.mr) return null;
    this.stopping = (async () => {
      const duration = this.elapsed;
      this.state = 'saving'; this.emit();
      const stopped = new Promise(r => { this.mr.onstop = r; });
      if (this.mr.state !== 'inactive') this.mr.stop();
      await stopped;
      await this.pending;
      const thumb = await (this.thumbPromise || null) || await grabThumb(this.thumbSource).catch(() => null);
      this.release();
      const chunks = await takeChunks(this.opts.rid);
      let blob = new Blob(chunks, { type: this.mime.split(';')[0] });
      blob = await fixWebmDuration(blob, duration);
      const o = this.opts;
      const rec = {
        id: o.rid, title: o.title || 'Recording', url: o.url || '', createdAt: o.createdAt || Date.now(),
        duration, width: this.width, height: this.height, mime: blob.type, size: blob.size,
        source: o.mode, thumb, edits: null, state: 'done', ...(o.private ? { private: true } : {}),
      };
      if (!blob.size) { await deleteRecording(o.rid); this.state = 'idle'; this.emit({ error: 'empty' }); return null; }
      await putRecording(rec, blob);
      this.state = 'idle';
      this.emit({ saved: rec.id });
      return rec;
    })();
    return this.stopping;
  }

  async cancel() {
    const rid = this.opts?.rid;
    if (this.mr && this.mr.state !== 'inactive') { const s = new Promise(r => { this.mr.onstop = r; }); this.mr.stop(); await s; }
    await this.pending;
    this.release();
    if (rid) { await takeChunks(rid).catch(() => {}); await deleteRecording(rid).catch(() => {}); }
    this.state = 'idle';
    this.emit({ cancelled: true });
  }

  release() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const st of this.streams) for (const t of st.getTracks()) t.stop();
    this.streams = [];
    this.stream?.getTracks().forEach(t => t.stop());
    this.compositeVideos?.forEach(v => { v.srcObject = null; });
    this.mask?.close(); this.mask = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

function cameraConstraints(s, w, h) {
  return { deviceId: s.cameraDeviceId ? { ideal: s.cameraDeviceId } : undefined, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } };
}

async function playing(track) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true;
  v.srcObject = new MediaStream([track]);
  await v.play().catch(() => {});
  for (let i = 0; i < 50 && !v.videoWidth; i++) await sleep(40);
  return v;
}

async function grabThumb(track) {
  if (!track || track.readyState !== 'live') return null;
  const v = await playing(track);
  const w = 480, h = Math.round(w * (v.videoHeight || 9) / (v.videoWidth || 16));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(v, 0, 0, w, h);
  v.srcObject = null;
  return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
}
