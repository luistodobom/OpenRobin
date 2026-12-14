// Progressive MP4 writer. Takes tracks (with their sample descriptions) and samples in chunks,
// keeps sample *data* in Blobs as it goes (so long downloads don't sit in JS memory), and
// writes ftyp + moov + mdat with the moov first ("fast start"). A/V sync is preserved with
// edit lists: a track that starts later than the others gets an empty edit for the gap, and
// the composition offset of the first frame (B-frames) is trimmed.
import { box, fullbox, u32, u32a, u16, u64, bytes, str } from './mp4.js';

const MOVIE_TS = 1000;
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

function langCode(l) {
  const s = /^[a-z]{3}$/.test(l || '') ? l : 'und';
  return ((s.charCodeAt(0) - 0x60) << 10) | ((s.charCodeAt(1) - 0x60) << 5) | (s.charCodeAt(2) - 0x60);
}
function runs(values) { // run-length encode → [[count, value]]
  const out = [];
  for (const v of values) { const last = out[out.length - 1]; if (last && last[1] === v) last[0]++; else out.push([1, v]); }
  return out;
}

export class MP4Writer {
  constructor() { this.tracks = []; this.chunks = []; this.bytes = 0; }

  /** @returns track index */
  addTrack({ kind, timescale, stsd, width = 0, height = 0, lang = 'und', editOffset = 0 }) {
    this.tracks.push({ kind, timescale, stsd, width, height, lang, editOffset, first: null, sizes: [], durs: [], ctss: [], syncs: [], chunkSamples: [] });
    return this.tracks.length - 1;
  }

  /** Append consecutive samples of one track as one chunk: [{ data, duration, cts, sync, dts }] */
  addSamples(t, samples) {
    if (!samples.length) return;
    const tr = this.tracks[t];
    if (tr.first == null) tr.first = { dts: samples[0].dts, cts: samples[0].cts };
    let size = 0;
    for (const s of samples) {
      tr.sizes.push(s.data.length); tr.durs.push(Math.max(0, Math.round(s.duration))); tr.ctss.push(Math.round(s.cts || 0)); tr.syncs.push(!!s.sync);
      size += s.data.length;
    }
    tr.chunkSamples.push(samples.length);
    this.chunks.push({ track: t, blob: new Blob(samples.map(s => s.data)), size, index: tr.chunkSamples.length - 1 });
    this.bytes += size;
  }

  get sampleCount() { return this.tracks.reduce((n, t) => n + t.sizes.length, 0); }

  /** Duration in seconds of the longest track. */
  get duration() { return Math.max(0, ...this.tracks.map(t => t.durs.reduce((a, b) => a + b, 0) / t.timescale)); }

  finish({ audioOnly = false } = {}) {
    const tracks = this.tracks.filter(t => t.sizes.length);
    if (!tracks.length) throw new Error('Nothing was downloaded');
    const large = this.bytes > 0xfff00000;
    const ftyp = audioOnly
      ? box('ftyp', str('M4A '), u32(0x200), str('M4A '), str('isom'), str('iso2'), str('mp42'))
      : box('ftyp', str('isom'), u32(0x200), str('isom'), str('iso2'), str('avc1'), str('mp41'));
    const mdatHdr = this.bytes + 8 > 0xffffffff ? 16 : 8;
    // Chunk offsets depend on the moov size, which doesn't depend on the offset values.
    const offsets = new Map();
    const build = () => this.#moov(tracks, offsets, large);
    let moov = build();
    let pos = ftyp.length + moov.length + mdatHdr;
    for (const c of this.chunks) { offsets.set(c, pos); pos += c.size; }
    moov = build();
    const head = mdatHdr === 16
      ? (() => { const h = new Uint8Array(16); const v = new DataView(h.buffer); v.setUint32(0, 1); h.set(str('mdat'), 4); v.setBigUint64(8, BigInt(this.bytes + 16)); return h; })()
      : (() => { const h = new Uint8Array(8); new DataView(h.buffer).setUint32(0, this.bytes + 8); h.set(str('mdat'), 4); return h; })();
    return new Blob([ftyp, moov, head, ...this.chunks.map(c => c.blob)], { type: audioOnly ? 'audio/mp4' : 'video/mp4' });
  }

  #moov(tracks, offsets, large) {
    // Presentation start of every track in seconds; the earliest one is time zero.
    const starts = tracks.map(t => (t.first.dts + t.first.cts - t.editOffset) / t.timescale);
    const zero = Math.min(...starts);
    let movieDur = 0;
    const traks = tracks.map((t, i) => {
      const id = i + 1;
      const mediaDur = t.durs.reduce((a, b) => a + b, 0);
      const delay = Math.max(0, starts[i] - zero);
      const shown = Math.max(0, mediaDur - t.first.cts);
      const edits = [];
      if (delay > 0.001) edits.push([Math.round(delay * MOVIE_TS), -1]);
      edits.push([Math.round(shown / t.timescale * MOVIE_TS), t.first.cts]);
      const tkDur = edits.reduce((a, e) => a + e[0], 0);
      movieDur = Math.max(movieDur, tkDur);
      const big = mediaDur > 0xffffffff || tkDur > 0xffffffff;
      const tkhd = big
        ? fullbox('tkhd', 1, 3, u64(0), u64(0), u32(id, 0), u64(tkDur), u32(0, 0), u16(0, 0, t.kind === 'audio' ? 0x100 : 0, 0), MATRIX, u32(Math.round(t.width * 65536), Math.round(t.height * 65536)))
        : fullbox('tkhd', 0, 3, u32(0, 0, id, 0, tkDur, 0, 0), u16(0, 0, t.kind === 'audio' ? 0x100 : 0, 0), MATRIX, u32(Math.round(t.width * 65536), Math.round(t.height * 65536)));
      const elst = fullbox('elst', 0, 0, u32(edits.length), ...edits.map(([d, m]) => new Uint8Array([...u32(d), ...u32(m < 0 ? 0xffffffff : m), ...u16(1, 0)])));
      const mdhd = mediaDur > 0xffffffff
        ? fullbox('mdhd', 1, 0, u64(0), u64(0), u32(t.timescale), u64(mediaDur), u16(langCode(t.lang), 0))
        : fullbox('mdhd', 0, 0, u32(0, 0, t.timescale, mediaDur), u16(langCode(t.lang), 0));
      const handler = t.kind === 'video' ? 'vide' : t.kind === 'audio' ? 'soun' : 'text';
      const name = { vide: 'VideoHandler', soun: 'SoundHandler', text: 'TextHandler' }[handler];
      const hdlr = fullbox('hdlr', 0, 0, u32(0), str(handler), u32(0, 0, 0), str(name), bytes(0));
      const mhd = t.kind === 'video' ? fullbox('vmhd', 0, 1, u16(0, 0, 0, 0)) : t.kind === 'audio' ? fullbox('smhd', 0, 0, u16(0, 0)) : fullbox('nmhd', 0, 0);
      const dinf = box('dinf', fullbox('dref', 0, 0, u32(1), fullbox('url ', 0, 1)));
      const stbl = box('stbl', t.stsd, ...this.#tables(t, i, offsets, large));
      return box('trak', tkhd, box('edts', elst), box('mdia', mdhd, hdlr, box('minf', mhd, dinf, stbl)));
    });
    const mvhd = fullbox('mvhd', 0, 0, u32(0, 0, MOVIE_TS, movieDur, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, new Uint8Array(24), u32(tracks.length + 1));
    return box('moov', mvhd, ...traks);
  }

  #tables(t, i, offsets, large) {
    const ti = this.tracks.indexOf(t);
    const out = [];
    const stts = runs(t.durs);
    out.push(fullbox('stts', 0, 0, u32(stts.length), u32a(stts.flat())));
    if (t.ctss.some(c => c !== 0)) {
      const neg = t.ctss.some(c => c < 0);
      const ctts = runs(t.ctss);
      out.push(fullbox('ctts', neg ? 1 : 0, 0, u32(ctts.length), u32a(ctts.flat())));
    }
    if (t.kind === 'video' && t.syncs.some(s => !s)) {
      const idx = []; t.syncs.forEach((s, k) => { if (s) idx.push(k + 1); });
      out.push(fullbox('stss', 0, 0, u32(idx.length), u32a(idx)));
    }
    const stsc = [];
    t.chunkSamples.forEach((n, k) => { if (!stsc.length || stsc[stsc.length - 1][1] !== n) stsc.push([k + 1, n, 1]); });
    out.push(fullbox('stsc', 0, 0, u32(stsc.length), u32a(stsc.flat())));
    out.push(fullbox('stsz', 0, 0, u32(0, t.sizes.length), u32a(t.sizes)));
    const mine = this.chunks.filter(c => c.track === ti);
    if (large) {
      const a = new Uint8Array(mine.length * 8); const v = new DataView(a.buffer);
      mine.forEach((c, k) => v.setBigUint64(k * 8, BigInt(offsets.get(c) || 0)));
      out.push(fullbox('co64', 0, 0, u32(mine.length), a));
    } else out.push(fullbox('stco', 0, 0, u32(mine.length), u32a(mine.map(c => offsets.get(c) || 0))));
    return out;
  }
}
