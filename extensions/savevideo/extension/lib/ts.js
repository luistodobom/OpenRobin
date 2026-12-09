// MPEG-2 Transport Stream demuxer (the classic HLS segment format) and ADTS "packed audio"
// demuxer. Streams H.264 video and AAC audio out as MP4-ready samples, keeping state across
// segments so durations and timestamps run on continuously.
import { box, fullbox, u16, u32, bytes } from './mp4.js';

export class Unsupported extends Error {
  constructor(what) { super(`Unsupported codec: ${what}`); this.name = 'Unsupported'; }
}

export const isTS = u8 => u8.length >= 188 && u8[0] === 0x47 && (u8.length < 376 || u8[188] === 0x47);

const STREAM = { 0x1b: 'h264', 0x0f: 'aac', 0x11: 'aac-latm', 0x24: 'hevc', 0x03: 'mp3', 0x04: 'mp3', 0x81: 'ac3', 0x87: 'eac3', 0x15: 'id3', 0x06: 'private' };
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

function readTs(u8, o) { // 33-bit PTS/DTS
  return (u8[o] & 0x0e) * 536870912 + (u8[o + 1] << 22 | (u8[o + 2] & 0xfe) << 14 | u8[o + 3] << 7 | (u8[o + 4] & 0xfe) >> 1);
}
const WRAP = 2 ** 33;

// ---------------------------------------------------------------- H.264 helpers
function nalUnits(u8) {
  const out = [];
  let i = 0, start = -1;
  const n = u8.length;
  while (i + 2 < n) {
    if (u8[i] === 0 && u8[i + 1] === 0 && u8[i + 2] === 1) {
      if (start >= 0) { let e = i; while (e > start && u8[e - 1] === 0) e--; out.push(u8.subarray(start, e)); }
      i += 3; start = i;
    } else i++;
  }
  if (start >= 0 && start < n) out.push(u8.subarray(start, n));
  return out;
}
function unescapeRbsp(u8) {
  const out = [];
  for (let i = 0; i < u8.length; i++) {
    if (i + 2 < u8.length && u8[i] === 0 && u8[i + 1] === 0 && u8[i + 2] === 3) { out.push(0, 0); i += 2; continue; }
    out.push(u8[i]);
  }
  return new Uint8Array(out);
}
class Bits {
  constructor(u8) { this.u8 = u8; this.p = 0; }
  bit() { const b = (this.u8[this.p >> 3] >> (7 - (this.p & 7))) & 1; this.p++; return b; }
  bits(n) { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + this.bit(); return v; }
  ue() { let z = 0; while (this.bit() === 0 && z < 32) z++; return z ? (2 ** z - 1) + this.bits(z) : 0; }
  se() { const k = this.ue(); return k & 1 ? (k + 1) / 2 : -k / 2; }
}
export function parseSPS(nal) {
  const b = new Bits(unescapeRbsp(nal.subarray(1)));
  const profile = b.bits(8), compat = b.bits(8), level = b.bits(8);
  b.ue();
  let chroma = 1, depthL = 0, depthC = 0;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    chroma = b.ue();
    if (chroma === 3) b.bit();
    depthL = b.ue(); depthC = b.ue(); b.bit();
    if (b.bit()) for (let i = 0; i < (chroma !== 3 ? 8 : 12); i++) if (b.bit()) {
      let last = 8, next = 8;
      for (let j = 0; j < (i < 6 ? 16 : 64); j++) { if (next !== 0) next = (last + b.se() + 256) % 256; last = next === 0 ? last : next; }
    }
  }
  b.ue();
  const poc = b.ue();
  if (poc === 0) b.ue();
  else if (poc === 1) { b.bit(); b.se(); b.se(); const n = b.ue(); for (let i = 0; i < n; i++) b.se(); }
  b.ue(); b.bit();
  const wMbs = b.ue() + 1, hMap = b.ue() + 1;
  const frameMbsOnly = b.bit();
  if (!frameMbsOnly) b.bit();
  b.bit();
  let cl = 0, cr = 0, ct = 0, cb = 0;
  if (b.bit()) { cl = b.ue(); cr = b.ue(); ct = b.ue(); cb = b.ue(); }
  const subW = chroma === 3 ? 1 : 2, subH = chroma === 1 ? 2 : 1;
  const cx = chroma === 0 ? 1 : subW, cy = (chroma === 0 ? 1 : subH) * (2 - frameMbsOnly);
  return {
    profile, compat, level, chroma, depthL, depthC,
    width: wMbs * 16 - cx * (cl + cr), height: (2 - frameMbsOnly) * hMap * 16 - cy * (ct + cb),
  };
}

function avcSampleEntry(sps, pps, info) {
  const avcCParts = [bytes(1, sps[1], sps[2], sps[3], 0xff, 0xe1), u16(sps.length), sps, bytes(1), u16(pps.length), pps];
  if (![66, 77, 88].includes(info.profile)) avcCParts.push(bytes(0xfc | info.chroma, 0xf8 | info.depthL, 0xf8 | info.depthC, 0));
  const avcC = box('avcC', ...avcCParts);
  const entry = box('avc1',
    bytes(0, 0, 0, 0, 0, 0), u16(1), new Uint8Array(16), u16(info.width, info.height),
    u32(0x00480000, 0x00480000, 0), u16(1), new Uint8Array(32), u16(0x18, 0xffff), avcC);
  return fullbox('stsd', 0, 0, u32(1), entry);
}

export function aacSampleEntry(objectType, rateIndex, channels) {
  const rate = AAC_RATES[rateIndex] || 44100;
  const asc = bytes((objectType << 3) | (rateIndex >> 1), ((rateIndex & 1) << 7) | (channels << 3));
  const desc = (tag, ...parts) => { const len = parts.reduce((t, p) => t + p.length, 0); return [bytes(tag, 0x80, 0x80, 0x80, len), ...parts]; };
  const flat = arrs => { const n = arrs.reduce((t, a) => t + a.length, 0); const o = new Uint8Array(n); let i = 0; for (const a of arrs) { o.set(a, i); i += a.length; } return o; };
  const dsi = flat(desc(5, asc));
  const dcd = flat(desc(4, bytes(0x40, 0x15, 0, 0, 0), u32(0, 0), dsi));
  const sl = flat(desc(6, bytes(2)));
  const es = flat(desc(3, u16(0), bytes(0), dcd, sl));
  const esds = fullbox('esds', 0, 0, es);
  const entry = box('mp4a', bytes(0, 0, 0, 0, 0, 0), u16(1), u32(0, 0), u16(channels || 2, 16, 0, 0), u32(rate * 65536), esds);
  return { stsd: fullbox('stsd', 0, 0, u32(1), entry), rate };
}

// ---------------------------------------------------------------- ADTS
function* adtsFrames(u8) {
  let i = 0;
  while (i + 7 <= u8.length) {
    if (u8[i] !== 0xff || (u8[i + 1] & 0xf6) !== 0xf0) { i++; continue; }
    const prot = !(u8[i + 1] & 1);
    const len = ((u8[i + 3] & 3) << 11) | (u8[i + 4] << 3) | (u8[i + 5] >> 5);
    if (len < 7 || i + len > u8.length) break;
    const hdr = prot ? 9 : 7;
    yield { profile: (u8[i + 2] >> 6) + 1, rateIndex: (u8[i + 2] >> 2) & 15, channels: ((u8[i + 2] & 1) << 2) | (u8[i + 3] >> 6), data: u8.subarray(i + hdr, i + len), blocks: (u8[i + 6] & 3) + 1 };
    i += len;
  }
}

// ---------------------------------------------------------------- track output
// Tracks are { kind, timescale, stsd, width, height, codec, lang, samples: [] } where samples are
// { data, duration, cts, sync, dts }. The demuxers fill samples; the caller drains them per segment.
class AudioTrack {
  constructor() { this.kind = 'audio'; this.samples = []; this.stsd = null; this.timescale = 0; this.codec = 'mp4a'; this.lang = 'und'; this.next = null; }
  push(frame, pts90k) {
    if (!this.stsd) {
      const e = aacSampleEntry(frame.profile, frame.rateIndex, frame.channels);
      this.stsd = e.stsd; this.timescale = e.rate;
    }
    const ts = this.timescale;
    const dur = 1024 * frame.blocks;
    const fromPts = pts90k != null ? Math.round(pts90k * ts / 90000) : null;
    // Keep a continuous running clock; only jump to the PTS when it drifts by more than a frame
    // (gaps), never backwards (discontinuities restart from the running clock).
    let dts = this.next ?? fromPts ?? 0;
    if (fromPts != null && this.next != null && fromPts - this.next > dur * 1.5 && fromPts - this.next < ts * 10) dts = fromPts;
    this.samples.push({ data: frame.data, duration: dur, cts: 0, sync: true, dts });
    this.next = dts + dur;
  }
  get startSeconds() { return this.first != null ? this.first : null; }
}

class VideoTrack {
  constructor() { this.kind = 'video'; this.samples = []; this.stsd = null; this.timescale = 90000; this.codec = 'avc1'; this.lang = 'und'; this.pending = null; this.lastDur = 3000; this.sps = null; this.pps = null; }
  pushAU(nals, pts, dts) {
    let sync = false, vcl = false;
    const keep = [];
    for (const n of nals) {
      const t = n[0] & 0x1f;
      if (t === 7) { if (!this.sps) { this.sps = n.slice(); this.info = parseSPS(n); } }
      else if (t === 8) { if (!this.pps) this.pps = n.slice(); }
      else if (t === 9 || t === 12) continue; // access unit delimiter, filler
      if (t === 5) sync = true;
      if (t >= 1 && t <= 5) vcl = true;
      keep.push(n);
    }
    if (!vcl) return;
    let size = 0; for (const n of keep) size += 4 + n.length;
    const data = new Uint8Array(size);
    let o = 0;
    for (const n of keep) { data[o] = n.length >>> 24; data[o + 1] = n.length >> 16 & 255; data[o + 2] = n.length >> 8 & 255; data[o + 3] = n.length & 255; data.set(n, o + 4); o += 4 + n.length; }
    if (!this.stsd && this.sps && this.pps) this.stsd = avcSampleEntry(this.sps, this.pps, this.info);
    this.width = this.info?.width; this.height = this.info?.height;
    const s = { data, pts, dts, sync, duration: 0, cts: 0 };
    if (this.pending) this.#finish(this.pending, dts);
    this.pending = s;
  }
  #finish(s, nextDts) {
    let d = nextDts - s.dts;
    if (d <= 0 || d > 90000 * 2) d = this.lastDur; // discontinuity: keep the previous frame duration
    else this.lastDur = d;
    s.duration = d;
    this.samples.push(s);
  }
  flush() { if (this.pending) { this.#finish(this.pending, this.pending.dts + this.lastDur); this.pending = null; } }
}

/** Streaming MPEG-TS demuxer. push(segmentBytes) adds samples to .video / .audio tracks. */
export class TSDemuxer {
  constructor({ wantVideo = true, wantAudio = true } = {}) {
    this.want = { video: wantVideo, audio: wantAudio };
    this.pmtPid = -1; this.pids = new Map(); // pid → { type, buf: [], len }
    this.video = null; this.audio = null; this.types = [];
    this.lastTs = new Map(); this.offsets = new Map(); // 33-bit wrap handling per pid
    this.audioRemainder = null;
  }
  #unwrap(pid, t) {
    const off = this.offsets.get(pid) || 0;
    let v = t + off;
    const last = this.lastTs.get(pid);
    if (last != null) {
      if (v < last - WRAP / 2) { this.offsets.set(pid, off + WRAP); v += WRAP; }
      else if (v > last + WRAP / 2) { this.offsets.set(pid, off - WRAP); v -= WRAP; }
    }
    this.lastTs.set(pid, v);
    return v;
  }
  push(u8) {
    for (let o = 0; o + 188 <= u8.length; o += 188) {
      if (u8[o] !== 0x47) { // resync
        const n = u8.indexOf(0x47, o + 1); if (n < 0) break; o = n - 188; continue;
      }
      const pusi = u8[o + 1] & 0x40;
      const pid = ((u8[o + 1] & 0x1f) << 8) | u8[o + 2];
      const afc = (u8[o + 3] >> 4) & 3;
      let p = o + 4;
      if (afc & 2) p += 1 + u8[o + 4];
      if (!(afc & 1) || p >= o + 188) continue;
      const payload = u8.subarray(p, o + 188);
      if (pid === 0) { if (pusi) this.#pat(payload); continue; }
      if (pid === this.pmtPid) { if (pusi) this.#pmt(payload); continue; }
      const st = this.pids.get(pid);
      if (!st) continue;
      if (pusi && st.buf.length) this.#pes(pid, st);
      if (pusi || st.buf.length) { st.buf.push(payload); st.len += payload.length; }
    }
    for (const [pid, st] of this.pids) if (st.buf.length) this.#pesIfComplete(pid, st);
  }
  flush() {
    for (const [pid, st] of this.pids) if (st.buf.length) this.#pes(pid, st);
    this.video?.flush();
  }
  #pat(p) {
    const ptr = p[0]; const s = p.subarray(1 + ptr);
    const len = ((s[1] & 0x0f) << 8) | s[2];
    for (let i = 8; i + 4 <= 3 + len - 4; i += 4) {
      const prog = (s[i] << 8) | s[i + 1];
      if (prog !== 0) { this.pmtPid = ((s[i + 2] & 0x1f) << 8) | s[i + 3]; break; }
    }
  }
  #pmt(p) {
    const ptr = p[0]; const s = p.subarray(1 + ptr);
    const len = ((s[1] & 0x0f) << 8) | s[2];
    const infoLen = ((s[10] & 0x0f) << 8) | s[11];
    let i = 12 + infoLen;
    const end = 3 + len - 4;
    const types = [];
    while (i + 5 <= end) {
      const type = s[i], pid = ((s[i + 1] & 0x1f) << 8) | s[i + 2];
      const esLen = ((s[i + 3] & 0x0f) << 8) | s[i + 4];
      let name = STREAM[type] || `0x${type.toString(16)}`;
      // Private streams carrying AC-3 / E-AC-3 are signalled by descriptors (DVB).
      if (type === 0x06) { const d = s.subarray(i + 5, i + 5 + esLen); for (let k = 0; k + 2 <= d.length; k += 2 + d[k + 1]) { if (d[k] === 0x6a) name = 'ac3'; else if (d[k] === 0x7a) name = 'eac3'; } }
      types.push(name);
      const kind = name === 'h264' || name === 'hevc' ? 'video' : ['aac', 'aac-latm', 'mp3', 'ac3', 'eac3'].includes(name) ? 'audio' : null;
      if (kind && this.want[kind] && !this.pids.has(pid) && ![...this.pids.values()].some(x => x.kind === kind)) {
        if (name !== 'h264' && name !== 'aac') throw new Unsupported(name);
        this.pids.set(pid, { type: name, kind, buf: [], len: 0 });
        if (kind === 'video') this.video = new VideoTrack(); else this.audio = new AudioTrack();
      }
      i += 5 + esLen;
    }
    this.types = types;
  }
  #pesIfComplete(pid, st) {
    // Audio PES packets carry their length: emit as soon as they're complete (keeps latency low).
    const first = st.buf[0];
    if (first.length < 6) return;
    const pesLen = (first[4] << 8) | first[5];
    if (pesLen && st.len >= pesLen + 6) this.#pes(pid, st);
  }
  #pes(pid, st) {
    const total = st.len;
    const data = st.buf.length === 1 ? st.buf[0] : (() => { const a = new Uint8Array(total); let o = 0; for (const b of st.buf) { a.set(b, o); o += b.length; } return a; })();
    st.buf = []; st.len = 0;
    if (data[0] !== 0 || data[1] !== 0 || data[2] !== 1) return;
    const flags = data[7], hdrLen = data[8];
    let pts = null, dts = null;
    if (flags & 0x80) pts = this.#unwrap(pid, readTs(data, 9));
    if (flags & 0x40) dts = readTs(data, 14) + (this.offsets.get(pid) || 0); else dts = pts;
    const pesLen = (data[4] << 8) | data[5];
    const payload = data.subarray(9 + hdrLen, pesLen ? Math.min(data.length, 6 + pesLen) : data.length);
    if (st.kind === 'video') {
      if (pts == null) return;
      this.video.pushAU(nalUnits(payload), pts, dts);
      const s = this.video.pending; if (s) s.cts = s.pts - s.dts;
    } else {
      let buf = payload;
      if (this.audioRemainder) { const a = new Uint8Array(this.audioRemainder.length + buf.length); a.set(this.audioRemainder); a.set(buf, this.audioRemainder.length); buf = a; this.audioRemainder = null; }
      let consumed = 0, k = 0;
      const rate = (f) => AAC_RATES[f.rateIndex] || 44100;
      for (const f of adtsFrames(buf)) {
        const framePts = pts != null ? pts + Math.round(k * 1024 * f.blocks * 90000 / rate(f)) : null;
        this.audio.push(f, k === 0 ? framePts : null);
        k++;
        consumed = f.data.byteOffset + f.data.length - buf.byteOffset;
      }
      if (consumed < buf.length && buf.length - consumed < 8192) this.audioRemainder = buf.slice(consumed);
    }
  }
  /** Start time (seconds, on the 90 kHz clock) of the first sample of each track. */
}

/** "Packed audio" HLS segments: raw ADTS with an ID3 tag carrying the 90 kHz start timestamp. */
export const isPackedAudio = u8 => (u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) || (u8[0] === 0xff && (u8[1] & 0xf6) === 0xf0);
export class AdtsDemuxer {
  constructor() { this.audio = new AudioTrack(); this.video = null; }
  push(u8) {
    let o = 0, pts = null;
    while (u8[o] === 0x49 && u8[o + 1] === 0x44 && u8[o + 2] === 0x33) {
      const size = ((u8[o + 6] & 0x7f) << 21) | ((u8[o + 7] & 0x7f) << 14) | ((u8[o + 8] & 0x7f) << 7) | (u8[o + 9] & 0x7f);
      const tag = u8.subarray(o + 10, o + 10 + size);
      const owner = 'com.apple.streaming.transportStreamTimestamp';
      const i = indexOfStr(tag, owner);
      if (i >= 0) { const t = tag.subarray(i + owner.length + 1, i + owner.length + 9); pts = (t[3] & 1) * 2 ** 32 + ((t[4] << 24) >>> 0) + (t[5] << 16) + (t[6] << 8) + t[7]; }
      o += 10 + size;
    }
    if (u8[o] === 0x49 && u8[o + 1] === 0x44 && u8[o + 2] === 0x33) return;
    let k = 0;
    for (const f of adtsFrames(u8.subarray(o))) {
      if (f.profile > 4) throw new Unsupported('aac');
      this.audio.push(f, k === 0 ? pts : null); k++;
    }
    if (u8[o] === 0xff && (u8[o + 1] & 0x06) !== 0) throw new Unsupported('mp3');
  }
  flush() {}
}
function indexOfStr(u8, s) {
  outer: for (let i = 0; i + s.length <= u8.length; i++) { for (let j = 0; j < s.length; j++) if (u8[i + j] !== s.charCodeAt(j)) continue outer; return i; }
  return -1;
}
