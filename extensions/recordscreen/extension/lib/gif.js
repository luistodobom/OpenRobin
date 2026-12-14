// A small animated-GIF encoder (GIF89a, looping), written for screen recordings:
// each frame gets its own 256-colour palette chosen by popularity on a 15-bit colour histogram
// (screens are mostly flat colours, which this keeps exact), pixels are mapped to the nearest
// palette colour, and unchanged pixels are made transparent so later frames compress well.

function palette(px) {
  const hist = new Uint32Array(32768);
  for (let i = 0; i < px.length; i += 4) hist[((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3)]++;
  const used = [];
  for (let k = 0; k < 32768; k++) if (hist[k]) used.push(k);
  used.sort((a, b) => hist[b] - hist[a]);
  // Popular colours first, but skip ones very close to colours already chosen so gradients
  // and anti-aliasing still get some of the 255 slots.
  const pick = [];
  const near = (k, j) => { const dr = (k >> 10) - (j >> 10), dg = ((k >> 5) & 31) - ((j >> 5) & 31), db = (k & 31) - (j & 31); return dr * dr + dg * dg + db * db; };
  for (const k of used) {
    if (pick.length >= 255) break;
    if (pick.length > 64 && pick.some(j => near(k, j) < 3)) continue;
    pick.push(k);
  }
  for (const k of used) { if (pick.length >= 255) break; if (!pick.includes(k)) pick.push(k); }
  const pal = new Uint8Array(256 * 3);
  pick.forEach((k, i) => { pal[i * 3] = ((k >> 10) << 3) | 4; pal[i * 3 + 1] = (((k >> 5) & 31) << 3) | 4; pal[i * 3 + 2] = ((k & 31) << 3) | 4; });
  return { pal, n: pick.length };
}

function indexer(pal, n) {
  const cache = new Int16Array(32768).fill(-1);
  return (r, g, b) => {
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let c = cache[k];
    if (c >= 0) return c;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) {
      const dr = pal[i * 3] - r, dg = pal[i * 3 + 1] - g, db = pal[i * 3 + 2] - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bd) { bd = d; best = i; if (!d) break; }
    }
    cache[k] = best;
    return best;
  };
}

class Bytes {
  constructor() { this.parts = []; this.buf = new Uint8Array(1 << 16); this.n = 0; }
  byte(b) { if (this.n === this.buf.length) this.flush(); this.buf[this.n++] = b; }
  word(w) { this.byte(w & 255); this.byte(w >> 8); }
  bytes(a) { for (const b of a) this.byte(b); }
  flush() { this.parts.push(this.buf.slice(0, this.n)); this.n = 0; }
  blob() { this.flush(); return new Blob(this.parts, { type: 'image/gif' }); }
}

function lzw(out, indices, minCode) {
  out.byte(minCode);
  const clear = 1 << minCode, eoi = clear + 1;
  let codeSize = minCode + 1, next = eoi + 1;
  let dict = new Map();
  let cur = 0, bits = 0;
  const block = new Uint8Array(255); let bl = 0;
  const emitByte = b => { block[bl++] = b; if (bl === 255) { out.byte(255); out.bytes(block); bl = 0; } };
  const emit = code => { cur |= code << bits; bits += codeSize; while (bits >= 8) { emitByte(cur & 255); cur >>>= 8; bits -= 8; } };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clear); dict = new Map(); codeSize = minCode + 1; next = eoi + 1;
    }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (bits > 0) emitByte(cur & 255);
  if (bl) { out.byte(bl); out.bytes(block.subarray(0, bl)); }
  out.byte(0);
}

/** frames: RGBA Uint8ClampedArrays (w×h). delayCs: delay per frame in 1/100 s. */
export async function encodeGif(frames, w, h, delayCs, onProgress = () => {}, signal) {
  const out = new Bytes();
  out.bytes([71, 73, 70, 56, 57, 97]); // GIF89a
  out.word(w); out.word(h); out.byte(0x70); out.byte(0); out.byte(0); // no global palette
  out.bytes([0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map(c => c.charCodeAt(0)), 3, 1, 0, 0, 0]); // loop forever
  let prev = null, prevIdx = null, prevPal = null;
  const TRANSPARENT = 255;
  for (let f = 0; f < frames.length; f++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const px = frames[f];
    const { pal, n } = palette(px);
    const idx = indexer(pal, n);
    const ind = new Uint8Array(w * h);
    let changed = 0;
    for (let i = 0, p = 0; i < ind.length; i++, p += 4) {
      // Pixels identical to the previous frame are left transparent (shows the frame below).
      if (prev && px[p] === prev[p] && px[p + 1] === prev[p + 1] && px[p + 2] === prev[p + 2]) { ind[i] = TRANSPARENT; continue; }
      ind[i] = idx(px[p], px[p + 1], px[p + 2]); changed++;
    }
    if (prev && !changed) { ind[0] = idx(px[0], px[1], px[2]); } // keep the frame (and its delay) valid
    out.bytes([0x21, 0xf9, 4, prev ? 0x05 : 0x04]); // graphic control: do not dispose, transparency on frames after the first
    out.word(delayCs); out.byte(TRANSPARENT); out.byte(0);
    out.byte(0x2c); out.word(0); out.word(0); out.word(w); out.word(h);
    out.byte(0x87); // local colour table, 256 entries
    out.bytes(pal);
    lzw(out, ind, 8);
    prev = px; prevIdx = ind; prevPal = pal;
    onProgress((f + 1) / frames.length);
    if (f % 3 === 0) await new Promise(r => setTimeout(r, 0));
  }
  out.byte(0x3b);
  return out.blob();
}
