// ISO BMFF (MP4) reading: boxes, init segments (moov → tracks with their raw sample
// descriptions) and fragments (moof/mdat → samples). Used for fragmented-MP4 HLS and DASH.

export const fourcc = (u8, o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
const dv = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

/** Top-level boxes in u8[start, end): [{ type, start, hdr, end }]. Stops at a truncated box. */
export function boxes(u8, start = 0, end = u8.length) {
  const v = dv(u8), out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = v.getUint32(o), hdr = 8;
    const type = fourcc(u8, o + 4);
    if (size === 1) { if (o + 16 > end) break; size = Number(v.getBigUint64(o + 8)); hdr = 16; }
    else if (size === 0) size = end - o;
    if (size < hdr || o + size > end) break;
    out.push({ type, start: o, hdr, end: o + size });
    o += size;
  }
  return out;
}
const child = (u8, box, type, skip = 0) => boxes(u8, box.start + box.hdr + skip, box.end).find(b => b.type === type);
const children = (u8, box, type, skip = 0) => boxes(u8, box.start + box.hdr + skip, box.end).filter(b => b.type === type);
function path(u8, box, ...types) {
  let b = box;
  for (const t of types) { b = b && child(u8, b, t); }
  return b;
}

export function isMP4(u8) {
  if (u8.length < 8) return false;
  return ['ftyp', 'styp', 'moof', 'moov', 'sidx', 'free', 'emsg', 'prft'].includes(fourcc(u8, 4));
}

const HANDLER = { vide: 'video', soun: 'audio', subt: 'text', text: 'text', sbtl: 'text' };

/**
 * Parse an init segment (ftyp + moov). Returns { tracks: Map(id → track), protected }.
 * track: { id, kind, timescale, stsd (raw stsd box), codec, width, height, lang, defaults }
 */
export function parseInit(u8) {
  const moov = boxes(u8).find(b => b.type === 'moov');
  if (!moov) throw new Error('No moov in init segment');
  const v = dv(u8);
  const trex = new Map();
  const mvex = child(u8, moov, 'mvex');
  if (mvex) for (const t of children(u8, mvex, 'trex')) {
    const p = t.start + t.hdr + 4;
    trex.set(v.getUint32(p), { descIndex: v.getUint32(p + 4), duration: v.getUint32(p + 8), size: v.getUint32(p + 12), flags: v.getUint32(p + 16) });
  }
  const mvhd = child(u8, moov, 'mvhd');
  const movieTs = mvhd ? v.getUint32(mvhd.start + mvhd.hdr + (u8[mvhd.start + mvhd.hdr] === 1 ? 20 : 12)) : 1000;
  const tracks = new Map();
  let prot = false;
  for (const trak of children(u8, moov, 'trak')) {
    const tkhd = child(u8, trak, 'tkhd');
    const tv = u8[tkhd.start + tkhd.hdr];
    const id = v.getUint32(tkhd.start + tkhd.hdr + (tv === 1 ? 20 : 12));
    const width = v.getUint32(tkhd.end - 8) / 65536, height = v.getUint32(tkhd.end - 4) / 65536;
    const mdia = child(u8, trak, 'mdia');
    const mdhd = child(u8, mdia, 'mdhd');
    const mv = u8[mdhd.start + mdhd.hdr];
    const timescale = v.getUint32(mdhd.start + mdhd.hdr + (mv === 1 ? 20 : 12));
    const langBits = v.getUint16(mdhd.start + mdhd.hdr + (mv === 1 ? 32 : 20));
    const lang = String.fromCharCode(((langBits >> 10) & 31) + 0x60, ((langBits >> 5) & 31) + 0x60, (langBits & 31) + 0x60);
    const hdlr = child(u8, mdia, 'hdlr');
    const handler = fourcc(u8, hdlr.start + hdlr.hdr + 8);
    const stsd = path(u8, mdia, 'minf', 'stbl', 'stsd');
    const entry = stsd && boxes(u8, stsd.start + stsd.hdr + 8, stsd.end)[0];
    const codec = entry?.type || '';
    if (codec === 'encv' || codec === 'enca') prot = true;
    // Edit list: where presentation starts in the media timeline (B-frame delay, AAC priming),
    // minus any initial empty edit (a delayed track). This is what lines tracks up with each other.
    let editOffset = 0;
    const elst = path(u8, trak, 'edts', 'elst');
    if (elst) {
      const ev = u8[elst.start + elst.hdr];
      let q = elst.start + elst.hdr + 4;
      const n = v.getUint32(q); q += 4;
      let empty = 0;
      for (let k = 0; k < n; k++) {
        const segDur = ev === 1 ? Number(v.getBigUint64(q)) : v.getUint32(q);
        const mt = ev === 1 ? Number(v.getBigInt64(q + 8)) : v.getInt32(q + 4);
        q += ev === 1 ? 20 : 12;
        if (mt === -1) { empty += segDur; continue; }
        editOffset = mt - Math.round(empty * timescale / movieTs);
        break;
      }
    }
    tracks.set(id, {
      id, kind: HANDLER[handler] || 'other', timescale, codec, width, height, lang: /^[a-z]{3}$/.test(lang) ? lang : 'und',
      editOffset, stsd: stsd ? u8.slice(stsd.start, stsd.end) : null, defaults: trex.get(id) || { duration: 0, size: 0, flags: 0 },
    });
  }
  return { tracks, protected: prot };
}

/**
 * Parse media fragments. Calls onSample(trackId, { data, dts, duration, cts, sync }) for each sample,
 * with dts in the track's timescale (from tfdt when present).
 * `state` keeps per-track decode time across calls for streams without tfdt.
 */
export function parseFragments(u8, init, state, onSample) {
  const v = dv(u8);
  for (const moof of boxes(u8).filter(b => b.type === 'moof')) {
    for (const traf of children(u8, moof, 'traf')) {
      const tfhd = child(u8, traf, 'tfhd');
      let p = tfhd.start + tfhd.hdr;
      const flags = v.getUint32(p) & 0xffffff; p += 4;
      const id = v.getUint32(p); p += 4;
      const track = init.tracks.get(id);
      if (!track) continue;
      const d = track.defaults;
      let base = moof.start, dDur = d.duration, dSize = d.size, dFlags = d.flags;
      if (flags & 0x1) { base = Number(v.getBigUint64(p)); p += 8; }
      if (flags & 0x2) p += 4;
      if (flags & 0x8) { dDur = v.getUint32(p); p += 4; }
      if (flags & 0x10) { dSize = v.getUint32(p); p += 4; }
      if (flags & 0x20) { dFlags = v.getUint32(p); p += 4; }
      const tfdt = child(u8, traf, 'tfdt');
      let dts = state.get(id) ?? 0;
      if (tfdt) {
        const ver = u8[tfdt.start + tfdt.hdr];
        dts = ver === 1 ? Number(v.getBigUint64(tfdt.start + tfdt.hdr + 4)) : v.getUint32(tfdt.start + tfdt.hdr + 4);
      }
      let dataPos = base;
      for (const trun of children(u8, traf, 'trun')) {
        let q = trun.start + trun.hdr;
        const ver = u8[q];
        const tf = v.getUint32(q) & 0xffffff; q += 4;
        const count = v.getUint32(q); q += 4;
        if (tf & 0x1) { dataPos = base + v.getInt32(q); q += 4; }
        let firstFlags = null;
        if (tf & 0x4) { firstFlags = v.getUint32(q); q += 4; }
        for (let i = 0; i < count; i++) {
          let dur = dDur, size = dSize, sf = i === 0 && firstFlags != null ? firstFlags : dFlags, cts = 0;
          if (tf & 0x100) { dur = v.getUint32(q); q += 4; }
          if (tf & 0x200) { size = v.getUint32(q); q += 4; }
          if (tf & 0x400) { sf = v.getUint32(q); q += 4; if (i === 0 && firstFlags != null) sf = firstFlags; }
          if (tf & 0x800) { cts = ver === 0 ? v.getUint32(q) : v.getInt32(q); q += 4; }
          if (dataPos + size > u8.length) break; // truncated
          onSample(id, { data: u8.subarray(dataPos, dataPos + size), dts, duration: dur, cts, sync: !(sf & 0x10000) });
          dataPos += size; dts += dur;
        }
      }
      state.set(id, dts);
    }
  }
}

// ---------------------------------------------------------------- writing
export function box(type, ...parts) {
  let size = 8;
  for (const p of parts) size += p.length;
  const out = new Uint8Array(size);
  const v = dv(out);
  v.setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let o = 8;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function fullbox(type, version, flags, ...parts) {
  return box(type, new Uint8Array([version, flags >> 16 & 255, flags >> 8 & 255, flags & 255]), ...parts);
}
export function u32(...ns) { const a = new Uint8Array(ns.length * 4); const v = dv(a); ns.forEach((n, i) => v.setUint32(i * 4, n >>> 0)); return a; }
export function u16(...ns) { const a = new Uint8Array(ns.length * 2); const v = dv(a); ns.forEach((n, i) => v.setUint16(i * 2, n & 0xffff)); return a; }
export function u64(n) { const a = new Uint8Array(8); dv(a).setBigUint64(0, BigInt(Math.max(0, Math.round(n)))); return a; }
export const bytes = (...ns) => new Uint8Array(ns);
export const str = s => new Uint8Array([...s].map(c => c.charCodeAt(0)));
/** u32 for long arrays (no argument spreading, which overflows the stack past ~100k values). */
export function u32a(arr) { const a = new Uint8Array(arr.length * 4); const v = dv(a); for (let i = 0; i < arr.length; i++) v.setUint32(i * 4, arr[i] >>> 0); return a; }
