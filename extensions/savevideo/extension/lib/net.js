// Network helper for the download engine: fetch a URL (optionally a byte range) into a
// Uint8Array, reporting progress as bytes arrive. Errors carry the HTTP status.

export class HttpError extends Error {
  constructor(status, url) { super(`HTTP ${status}`); this.name = 'HttpError'; this.status = status; this.url = url; }
}

export async function fetchBytes(url, { range = null, signal, onBytes } = {}) {
  const headers = {};
  if (range) headers.Range = `bytes=${range.start}-${range.len != null ? range.start + range.len - 1 : ''}`;
  const res = await fetch(url, { headers, signal, credentials: 'include', cache: 'no-store', referrerPolicy: 'no-referrer-when-downgrade' });
  if (!res.ok) throw new HttpError(res.status, url);
  let u8;
  if (!onBytes || !res.body) u8 = new Uint8Array(await res.arrayBuffer());
  else {
    const reader = res.body.getReader();
    const parts = []; let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); n += value.length;
      onBytes(n);
    }
    u8 = new Uint8Array(n);
    let o = 0; for (const p of parts) { u8.set(p, o); o += p.length; }
  }
  // A server that ignores Range sends the whole file: cut out the part we asked for.
  if (range && res.status === 200 && range.len != null && u8.length > range.len) u8 = u8.subarray(range.start, range.start + range.len);
  return u8;
}
