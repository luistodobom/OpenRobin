// MediaRecorder writes WebM files as a live stream: the Segment has an "unknown" size and its
// Info element has no Duration (Chrome) or a zero one (Firefox), so players show no length and
// seek poorly. This sets the Duration (float64, in TimecodeScale units) in the Info element.
// The Segment size stays "unknown", so changing the length of Info is safe.
const ID_SEGMENT = 0x18538067, ID_INFO = 0x1549a966, ID_TIMECODESCALE = 0x2ad7b1, ID_DURATION = 0x4489;

function readVint(b, p, keepMarker) {
  const first = b[p];
  let len = 1, mask = 0x80;
  while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
  if (len > 8) throw new Error('bad vint');
  let v = keepMarker ? first : first & (mask - 1);
  for (let i = 1; i < len; i++) v = v * 256 + b[p + i];
  const allOnes = !keepMarker && v === 2 ** (7 * len) - 1;
  return { v: allOnes ? -1 : v, len };
}
function sizeVint8(n) { // 8-byte EBML size
  const out = new Uint8Array(8);
  out[0] = 0x01;
  for (let i = 7; i >= 1; i--) { out[i] = n % 256; n = Math.floor(n / 256); }
  return out;
}

/** Returns a new Blob with the duration (seconds) set, or the original blob if it can't be patched. */
export async function fixWebmDuration(blob, seconds) {
  if (!/webm/.test(blob.type) || !(seconds > 0)) return blob;
  const head = new Uint8Array(await blob.slice(0, Math.min(blob.size, 65536)).arrayBuffer());
  try {
    let p = 0;
    // EBML header
    const h = readVint(head, p, true); p += h.len;
    const hs = readVint(head, p); p += hs.len + hs.v;
    const seg = readVint(head, p, true); if (seg.v !== ID_SEGMENT) return blob; p += seg.len;
    const segSize = readVint(head, p); p += segSize.len;
    while (p < head.length) {
      const id = readVint(head, p, true); const size = readVint(head, p + id.len);
      const dataStart = p + id.len + size.len;
      if (id.v !== ID_INFO) { if (size.v < 0) return blob; p = dataStart + size.v; continue; }
      // Walk Info's children, find TimecodeScale and check there's no Duration yet.
      let q = dataStart, scale = 1e6, existing = null;
      const end = dataStart + size.v;
      while (q < end) {
        const cid = readVint(head, q, true); const cs = readVint(head, q + cid.len);
        const cd = q + cid.len + cs.len;
        if (cid.v === ID_DURATION) existing = { at: cd, size: cs.v };
        if (cid.v === ID_TIMECODESCALE) { scale = 0; for (let i = 0; i < cs.v; i++) scale = scale * 256 + head[cd + i]; }
        q = cd + cs.v;
      }
      // Firefox writes a Duration of 0: overwrite it in place.
      if (existing) {
        if (existing.size !== 4 && existing.size !== 8) return blob;
        const patched = head.slice(0, existing.at + existing.size);
        const dv = new DataView(patched.buffer, existing.at, existing.size);
        existing.size === 8 ? dv.setFloat64(0, seconds * 1e9 / scale) : dv.setFloat32(0, seconds * 1e9 / scale);
        return new Blob([patched, blob.slice(existing.at + existing.size)], { type: blob.type });
      }
      const dur = new Uint8Array(11);
      dur[0] = 0x44; dur[1] = 0x89; dur[2] = 0x88; // id + size 8
      new DataView(dur.buffer).setFloat64(3, seconds * 1e9 / scale);
      const body = new Uint8Array(size.v + dur.length);
      body.set(head.subarray(dataStart, end)); body.set(dur, size.v);
      const info = new Uint8Array(id.len + 8 + body.length);
      info.set(head.subarray(p, p + id.len)); info.set(sizeVint8(body.length), id.len); info.set(body, id.len + 8);
      return new Blob([head.subarray(0, p), info, blob.slice(end)], { type: blob.type });
    }
  } catch { /* leave it alone */ }
  return blob;
}
