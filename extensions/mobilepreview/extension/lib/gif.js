// A small streaming GIF encoder for screen recordings.
//
// Each frame gets its own 256-colour palette (median cut over a sample of its pixels), so
// pages with photos and pages with flat UI both look right; frames are LZW-compressed as
// they arrive, so memory stays small however long the recording is.

export class GifEncoder {
  constructor(width, height) {
    this.w = width; this.h = height;
    this.parts = [];
    const head = new ByteBuf();
    head.str('GIF89a');
    head.u16(width); head.u16(height);
    head.byte(0x70); head.byte(0); head.byte(0); // no global colour table, 8-bit colour resolution
    // Loop forever (NETSCAPE2.0 application extension).
    head.bytes([0x21, 0xff, 0x0b]); head.str('NETSCAPE2.0'); head.bytes([0x03, 0x01, 0x00, 0x00, 0x00]);
    this.parts.push(head.done());
    this.frames = 0;
  }

  /** rgba: Uint8ClampedArray of width*height*4; delay in milliseconds. */
  addFrame(rgba, delay) {
    const palette = medianCut(rgba, 256);
    const indices = mapPixels(rgba, palette);
    const b = new ByteBuf();
    const cs = Math.max(2, Math.round(delay / 10));
    b.bytes([0x21, 0xf9, 0x04, 0x00, cs & 255, cs >> 8, 0x00, 0x00]); // graphic control: delay
    b.byte(0x2c); b.u16(0); b.u16(0); b.u16(this.w); b.u16(this.h);
    b.byte(0x87); // local colour table, 256 entries
    for (let i = 0; i < 256; i++) { const c = palette[i] || [0, 0, 0]; b.bytes(c); }
    b.byte(8);
    lzw(indices, 8, b);
    b.byte(0);
    this.parts.push(b.done());
    this.frames++;
  }

  finish() {
    this.parts.push(new Uint8Array([0x3b]));
    return new Blob(this.parts, { type: 'image/gif' });
  }
}

class ByteBuf {
  constructor() { this.a = new Uint8Array(1 << 16); this.n = 0; }
  grow(k) { if (this.n + k <= this.a.length) return; const b = new Uint8Array(Math.max(this.a.length * 2, this.n + k)); b.set(this.a); this.a = b; }
  byte(v) { this.grow(1); this.a[this.n++] = v; }
  bytes(arr) { this.grow(arr.length); for (const v of arr) this.a[this.n++] = v; }
  u16(v) { this.byte(v & 255); this.byte((v >> 8) & 255); }
  str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
  done() { return this.a.slice(0, this.n); }
}

function medianCut(rgba, n) {
  // Sample up to ~50k pixels.
  const total = rgba.length >> 2, step = Math.max(1, Math.floor(total / 50000));
  const m = Math.ceil(total / step);
  const px = new Uint8Array(m * 3);
  let k = 0;
  for (let i = 0; i < total; i += step) { const j = i << 2; px[k++] = rgba[j]; px[k++] = rgba[j + 1]; px[k++] = rgba[j + 2]; }
  let idx = Array.from({ length: k / 3 }, (_, i) => i);
  const boxes = [idx];
  const range = box => {
    let r = [255, 255, 255, 0, 0, 0];
    for (const i of box) for (let c = 0; c < 3; c++) { const v = px[i * 3 + c]; if (v < r[c]) r[c] = v; if (v > r[c + 3]) r[c + 3] = v; }
    return [r[3] - r[0], r[4] - r[1], r[5] - r[2]];
  };
  while (boxes.length < n) {
    // Split the box with the widest colour range.
    let best = -1, bestR = 0, bestC = 0;
    for (let b = 0; b < boxes.length; b++) {
      if (boxes[b].length < 2) continue;
      const r = range(boxes[b]);
      const c = r[0] >= r[1] && r[0] >= r[2] ? 0 : r[1] >= r[2] ? 1 : 2;
      if (r[c] > bestR) { bestR = r[c]; best = b; bestC = c; }
    }
    if (best < 0 || bestR === 0) break;
    const box = boxes[best].sort((a, b) => px[a * 3 + bestC] - px[b * 3 + bestC]);
    const mid = box.length >> 1;
    boxes.splice(best, 1, box.slice(0, mid), box.slice(mid));
  }
  return boxes.map(box => {
    let r = 0, g = 0, b = 0;
    for (const i of box) { r += px[i * 3]; g += px[i * 3 + 1]; b += px[i * 3 + 2]; }
    const l = box.length || 1;
    return [Math.round(r / l), Math.round(g / l), Math.round(b / l)];
  });
}

function mapPixels(rgba, pal) {
  const total = rgba.length >> 2, out = new Uint8Array(total);
  const cache = new Int16Array(32768).fill(-1);
  for (let i = 0; i < total; i++) {
    const j = i << 2, r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let c = cache[key];
    if (c < 0) {
      let bd = 1e9;
      for (let p = 0; p < pal.length; p++) {
        const dr = pal[p][0] - r, dg = pal[p][1] - g, db = pal[p][2] - b;
        const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
        if (d < bd) { bd = d; c = p; }
      }
      cache[key] = c;
    }
    out[i] = c;
  }
  return out;
}

// GIF-flavoured LZW, written as length-prefixed sub-blocks of up to 255 bytes.
function lzw(indices, minSize, b) {
  const clear = 1 << minSize, eoi = clear + 1;
  let size = minSize + 1, next = eoi + 1;
  let table = new Map();
  let cur = 0, bits = 0;
  const block = new Uint8Array(255); let bn = 0;
  const flushBlock = () => { if (!bn) return; b.byte(bn); b.bytes(block.subarray(0, bn)); bn = 0; };
  const put = byte => { block[bn++] = byte; if (bn === 255) flushBlock(); };
  const emit = code => { cur |= code << bits; bits += size; while (bits >= 8) { put(cur & 255); cur >>>= 8; bits -= 8; } };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const code = table.get(key);
    if (code !== undefined) { prefix = code; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      table = new Map(); size = minSize + 1; next = eoi + 1;
    } else {
      if (next >= (1 << size)) size++;
      table.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) put(cur & 255);
  flushBlock();
}
