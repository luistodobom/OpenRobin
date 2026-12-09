// A small zip reader/writer for Office Open XML, OpenDocument and EPUB files. No dependencies:
// entries are inflated with DecompressionStream('deflate-raw') and deflated with
// CompressionStream('deflate-raw'). Entries that are not changed are copied byte for byte
// (still compressed), so a round trip keeps everything we don't touch exactly as it was.
// Order is kept, which matters for EPUB/ODF: `mimetype` must stay first and stored.

const dec = new TextDecoder();
const enc = new TextEncoder();

let CRC_TABLE;
export function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
export const inflateRaw = bytes => pipe(bytes, new DecompressionStream('deflate-raw'));
export const deflateRaw = bytes => pipe(bytes, new CompressionStream('deflate-raw'));

export class Zip {
  constructor(entries = []) { this.entries = entries; }

  static async read(input) {
    const buf = input instanceof ArrayBuffer ? input : input.buffer ? input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) : await input.arrayBuffer();
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    // End of central directory: the last PK\5\6 within the final 64 KB + 22 bytes.
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('This file is damaged or isn’t a valid document.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    if (p === 0xffffffff) throw new Error('This document is too large (ZIP64) to open.');
    const entries = [];
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('This file is damaged or isn’t a valid document.');
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      const time = dv.getUint16(p + 12, true);
      const date = dv.getUint16(p + 14, true);
      const crc = dv.getUint32(p + 16, true);
      const csize = dv.getUint32(p + 20, true);
      const usize = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const extAttr = dv.getUint32(p + 38, true);
      const local = dv.getUint32(p + 42, true);
      const name = (flags & 0x800 ? dec : new TextDecoder('latin1')).decode(u8.subarray(p + 46, p + 46 + nl));
      p += 46 + nl + xl + cl;
      if (flags & 1) throw new Error('This document is password-protected.');
      const lnl = dv.getUint16(local + 26, true), lxl = dv.getUint16(local + 28, true);
      const start = local + 30 + lnl + lxl;
      entries.push({ name, method, time, date, crc, csize, usize, extAttr, raw: u8.subarray(start, start + csize) });
    }
    return new Zip(entries);
  }

  get(name) { return this.entries.find(e => e.name === name); }
  names() { return this.entries.map(e => e.name); }
  has(name) { return !!this.get(name); }

  async bytes(name) {
    const e = typeof name === 'string' ? this.get(name) : name;
    if (!e) return null;
    if (e.data) return e.data;
    if (e.method === 0) return e.raw;
    if (e.method === 8) return inflateRaw(e.raw);
    throw new Error(`Unsupported compression in ${e.name}`);
  }
  async text(name) { const b = await this.bytes(name); return b && dec.decode(b); }

  set(name, data) {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    let e = this.get(name);
    if (!e) { e = { name, method: 8, time: 0, date: 0x21, extAttr: 0 }; this.entries.push(e); }
    e.data = bytes;
  }

  async toBlob(type = 'application/zip') {
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const e of this.entries) {
      const nameBytes = enc.encode(e.name);
      const utf8 = /[^\x00-\x7f]/.test(e.name);
      let raw = e.raw, crc = e.crc, usize = e.usize, method = e.method;
      if (e.data) {
        crc = crc32(e.data); usize = e.data.length;
        if (method === 0) raw = e.data; else { method = 8; raw = await deflateRaw(e.data); }
      }
      const flags = utf8 ? 0x800 : 0;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, flags, true);
      lh.setUint16(8, method, true); lh.setUint16(10, e.time, true); lh.setUint16(12, e.date, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, raw.length, true); lh.setUint32(22, usize, true);
      lh.setUint16(26, nameBytes.length, true); lh.setUint16(28, 0, true);
      chunks.push(new Uint8Array(lh.buffer), nameBytes, raw);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, flags, true);
      ch.setUint16(10, method, true); ch.setUint16(12, e.time, true); ch.setUint16(14, e.date, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, raw.length, true); ch.setUint32(24, usize, true);
      ch.setUint16(28, nameBytes.length, true); ch.setUint32(38, e.extAttr || 0, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nameBytes);
      offset += 30 + nameBytes.length + raw.length;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.entries.length, true); end.setUint16(10, this.entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type });
  }
}
