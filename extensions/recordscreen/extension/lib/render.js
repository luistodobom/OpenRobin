// Applies edits and exports. Edits are non-destructive and stored with the recording:
//
//   { trim: { start, end } | null,          seconds of the source
//     cuts: [{ start, end }],                sections removed
//     crop: { x, y, w, h } | null,           fractions of the source frame
//     texts: [{ id, start, end, x, y, text, size, color, bg }],  x/y/size as fractions of the source frame
//     blurs: [{ id, start, end, x, y, w, h }] }
//
// Video exports play the source in real time into a canvas and record it with MediaRecorder,
// so they take as long as the edited video. Unedited exports in the recording's own format
// are instant (the file itself). GIF and audio exports don't need real time.
import { fixWebmDuration } from './webm-duration.js';
import { encodeGif } from './gif.js';
import { MP4_TYPE, WEBM_TYPE } from './platform.js';
import { sleep } from './util.js';

export const EMPTY_EDITS = () => ({ trim: null, cuts: [], crop: null, texts: [], blurs: [] });

export function normalizeEdits(e) { return { ...EMPTY_EDITS(), ...(e || {}) }; }

export function hasEdits(e) {
  e = normalizeEdits(e);
  return !!(e.trim || e.cuts.length || e.crop || e.texts.length || e.blurs.length);
}

/** The kept [start, end] segments of the source, in order. */
export function segments(e, duration) {
  e = normalizeEdits(e);
  const a = Math.max(0, e.trim?.start || 0), b = Math.min(duration, e.trim?.end ?? duration);
  const cuts = e.cuts.map(c => [Math.max(a, c.start), Math.min(b, c.end)]).filter(([s, t]) => t > s).sort((x, y) => x[0] - y[0]);
  const out = []; let t = a;
  for (const [s, u] of cuts) { if (s > t) out.push([t, s]); t = Math.max(t, u); }
  if (b > t) out.push([t, b]);
  return out.filter(([s, u]) => u - s > 0.01);
}
export const editedDuration = (e, d) => segments(e, d).reduce((n, [s, t]) => n + t - s, 0);

export function outputSize(e, vw, vh) {
  const c = normalizeEdits(e).crop || { x: 0, y: 0, w: 1, h: 1 };
  const even = n => Math.max(2, Math.round(n / 2) * 2);
  return { w: even(c.w * vw), h: even(c.h * vh) };
}

let pix; // scratch canvas for blur boxes
/** Draws the frame at source time t with crop, blur boxes and texts into g (W×H). */
export function drawFrame(g, video, e, t, W, H) {
  e = normalizeEdits(e);
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) return;
  const c = e.crop || { x: 0, y: 0, w: 1, h: 1 };
  const sx = c.x * vw, sy = c.y * vh, sw = c.w * vw, sh = c.h * vh;
  g.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
  const map = (x, y) => [(x * vw - sx) / sw * W, (y * vh - sy) / sh * H];
  for (const b of e.blurs) {
    if (t < b.start || t > b.end) continue;
    const [x0, y0] = map(b.x, b.y), [x1, y1] = map(b.x + b.w, b.y + b.h);
    const w = x1 - x0, h = y1 - y0;
    if (w < 1 || h < 1) continue;
    // Pixelate: shrink to big blocks and scale back up without smoothing (nothing readable survives).
    const block = Math.max(8, Math.round(Math.min(W, H) / 40));
    pix ||= document.createElement('canvas');
    pix.width = Math.max(1, Math.ceil(w / block)); pix.height = Math.max(1, Math.ceil(h / block));
    const p = pix.getContext('2d');
    p.imageSmoothingEnabled = true;
    p.drawImage(g.canvas, x0, y0, w, h, 0, 0, pix.width, pix.height);
    g.save(); g.imageSmoothingEnabled = false;
    g.drawImage(pix, 0, 0, pix.width, pix.height, x0, y0, w, h);
    g.restore();
  }
  for (const x of e.texts) {
    if (t < x.start || t > x.end || !x.text) continue;
    const [px, py] = map(x.x, x.y);
    const size = Math.max(8, x.size * vh / sh * H);
    g.save();
    g.font = `600 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    g.textBaseline = 'top';
    const lines = String(x.text).split('\n');
    const lh = size * 1.25;
    const tw = Math.max(...lines.map(l => g.measureText(l).width));
    if (x.bg) {
      const pad = size * 0.35;
      g.fillStyle = x.bg; g.beginPath();
      g.roundRect(px - pad, py - pad * 0.7, tw + pad * 2, lh * lines.length + pad * 1.1, size * 0.3); g.fill();
    }
    g.fillStyle = x.color || '#fff';
    lines.forEach((l, i) => g.fillText(l, px, py + i * lh));
    g.restore();
  }
}

export function videoFor(blob) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  v.src = URL.createObjectURL(blob);
  return v;
}
export async function loaded(v) {
  if (v.readyState < 1) await new Promise((r, j) => { v.onloadedmetadata = r; v.onerror = () => j(new Error('This video can’t be played.')); });
  return realDuration(v);
}
/** MediaRecorder files may report an Infinity duration until the end has been seen once. */
export async function realDuration(v) {
  if (Number.isFinite(v.duration) && v.duration > 0) return v.duration;
  await new Promise(r => { v.ontimeupdate = () => { v.ontimeupdate = null; r(); }; v.currentTime = 1e9; });
  const d = v.duration;
  v.currentTime = 0;
  await new Promise(r => { v.onseeked = () => { v.onseeked = null; r(); }; });
  return Number.isFinite(d) ? d : 0;
}
export function seek(v, t) {
  return new Promise(r => {
    if (Math.abs(v.currentTime - t) < 0.001 && v.readyState >= 2) return r();
    const done = () => { v.removeEventListener('seeked', done); r(); };
    v.addEventListener('seeked', done); v.currentTime = t;
  });
}

export function mimeFor(format) {
  if (format === 'mp4') return MP4_TYPE;
  if (format === 'webm') return WEBM_TYPE;
  return '';
}

/**
 * Real-time render of one or more sources into one video.
 *   parts: [{ blob, edits }]  (joined in order; each scaled to fit the first one's size)
 *   format: 'mp4' | 'webm'
 */
export async function renderVideo(parts, { format, onProgress = () => {}, signal } = {}) {
  const mimeType = mimeFor(format) || WEBM_TYPE;
  const vids = [];
  try {
    for (const p of parts) {
      const v = videoFor(p.blob); vids.push(v);
      const d = await loaded(v);
      p.segs = segments(p.edits, d);
      p.v = v;
    }
    const first = parts[0];
    const { w: W, h: H } = outputSize(first.edits, first.v.videoWidth, first.v.videoHeight);
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d', { alpha: false });
    const stream = canvas.captureStream(0);
    const vtrack = stream.getVideoTracks()[0];
    const ac = new AudioContext();
    const dest = ac.createMediaStreamDestination();
    for (const p of parts) { p.v.muted = false; ac.createMediaElementSource(p.v).connect(dest); }
    const out = new MediaStream([vtrack, ...dest.stream.getAudioTracks()]);
    const total = parts.reduce((n, p) => n + p.segs.reduce((m, [a, b]) => m + b - a, 0), 0);
    const bps = Math.min(40e6, Math.max(2e6, 8e6 * W * H / (1920 * 1080)));
    const mr = new MediaRecorder(out, { mimeType, videoBitsPerSecond: bps, audioBitsPerSecond: 128000 });
    const chunks = [];
    mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    let done = 0;

    for (const p of parts) {
      const v = p.v;
      const { w: pw, h: ph } = outputSize(p.edits, v.videoWidth, v.videoHeight);
      const scale = Math.min(W / pw, H / ph), dw = Math.round(pw * scale), dh = Math.round(ph * scale);
      const off = document.createElement('canvas'); off.width = pw; off.height = ph;
      const og = off.getContext('2d', { alpha: false });
      const paint = () => {
        drawFrame(og, v, p.edits, v.currentTime, pw, ph);
        g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
        g.drawImage(off, (W - dw) / 2, (H - dh) / 2, dw, dh);
        vtrack.requestFrame?.();
      };
      for (const [a, b] of p.segs) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        await seek(v, a);
        paint();
        if (mr.state === 'inactive') mr.start(1000); else mr.resume();
        await v.play();
        await new Promise((resolve, reject) => {
          let id;
          const tick = () => {
            if (signal?.aborted) { v.pause(); return reject(new DOMException('Cancelled', 'AbortError')); }
            paint();
            onProgress(Math.min(1, (done + v.currentTime - a) / total));
            if (v.currentTime >= b - 0.005 || v.ended) { v.pause(); return resolve(); }
            id = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : setTimeout(tick, 1000 / 60);
          };
          tick();
          v.onended = () => { v.pause(); resolve(); };
        });
        mr.pause();
        done += b - a;
      }
    }
    const stopped = new Promise(r => { mr.onstop = r; });
    mr.stop(); await stopped;
    ac.close().catch(() => {});
    let blob = new Blob(chunks, { type: mimeType.split(';')[0] });
    blob = await fixWebmDuration(blob, total);
    onProgress(1);
    return { blob, duration: total, width: W, height: H };
  } finally {
    for (const v of vids) { v.pause(); URL.revokeObjectURL(v.src); v.removeAttribute('src'); v.load(); }
  }
}

/** Animated GIF of the edited video (frames taken by seeking, so faster than real time). */
export async function renderGif(blob, edits, { fps = 10, maxWidth = 640, onProgress = () => {}, signal } = {}) {
  const v = videoFor(blob);
  try {
    const d = await loaded(v);
    const segs = segments(edits, d);
    const { w: ow, h: oh } = outputSize(edits, v.videoWidth, v.videoHeight);
    const scale = Math.min(1, maxWidth / ow);
    const W = Math.max(2, Math.round(ow * scale)), H = Math.max(2, Math.round(oh * scale));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true, alpha: false });
    const times = [];
    for (const [a, b] of segs) for (let t = a; t < b; t += 1 / fps) times.push(t);
    const frames = [];
    for (let i = 0; i < times.length; i++) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      await seek(v, times[i]);
      drawFrame(g, v, edits, times[i], W, H);
      frames.push(g.getImageData(0, 0, W, H).data);
      onProgress(0.6 * (i + 1) / times.length);
      if (i % 5 === 0) await sleep(0);
    }
    const out = await encodeGif(frames, W, H, Math.round(100 / fps), p => onProgress(0.6 + 0.4 * p), signal);
    return { blob: out, width: W, height: H };
  } finally { URL.revokeObjectURL(v.src); }
}

/** Audio only, as 16-bit WAV (lossless; decoded by the browser, edits applied to the samples). */
export async function renderWav(blob, edits, { onProgress = () => {} } = {}) {
  const ac = new OfflineAudioContext(1, 1, 48000);
  let buf;
  try { buf = await ac.decodeAudioData(await blob.arrayBuffer()); }
  catch { throw new Error('This recording has no sound to export.'); }
  onProgress(0.5);
  const segs = segments(edits, buf.duration);
  const sr = buf.sampleRate, ch = Math.min(2, buf.numberOfChannels);
  const n = segs.reduce((k, [a, b]) => k + Math.round((b - a) * sr), 0);
  const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); data.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
  data.setUint32(24, sr, true); data.setUint32(28, sr * ch * 2, true); data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true);
  str(36, 'data'); data.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  let o = 44;
  for (const [a, b] of segs) {
    const s0 = Math.round(a * sr), s1 = Math.min(buf.length, s0 + Math.round((b - a) * sr));
    for (let s = s0; s < s1; s++) for (let c = 0; c < ch; c++) {
      const x = Math.max(-1, Math.min(1, chans[c][s])); data.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2;
    }
  }
  onProgress(1);
  return { blob: new Blob([data.buffer.slice(0, o)], { type: 'audio/wav' }) };
}

/** The current frame (with edits) as PNG. */
export async function framePng(video, edits) {
  const { w, h } = outputSize(edits, video.videoWidth, video.videoHeight);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  drawFrame(c.getContext('2d'), video, edits, video.currentTime, w, h);
  return await new Promise(r => c.toBlob(r, 'image/png'));
}
