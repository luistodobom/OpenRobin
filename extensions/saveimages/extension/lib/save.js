// Reading, converting and zipping image bytes. Needs a DOM (an <img> + <canvas> decode SVG and
// every other format), so it runs in Chrome's offscreen document, Firefox's background page,
// and Safari's extension pages. Reading bytes from another site needs host access for it
// (see originsFor / the pages that ask for it).
import { makeZip } from './zip.js';
import { extFromMime } from './images.js';

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Host-permission patterns needed to read these images' bytes. */
export function originsFor(urls) {
  const set = new Set();
  for (const u of urls) {
    try { const x = new URL(u); if (x.protocol === 'http:' || x.protocol === 'https:') set.add(`${x.protocol}//${x.hostname}/*`); } catch { /* ignore */ }
  }
  return [...set];
}

export async function fetchImage(url) {
  const res = await fetch(url, { credentials: 'include', cache: 'force-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

export function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, revoke: () => URL.revokeObjectURL(url) });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This file isn’t an image the browser can open')); };
    img.src = url;
  });
}

export function canvasToBlob(canvas, to, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Couldn’t encode the image'))), MIME[to], quality));
}

/** Whether this browser can encode WebP (Safari can't). */
export function canEncodeWebp() {
  try { const c = document.createElement('canvas'); c.width = c.height = 1; return c.toDataURL('image/webp').startsWith('data:image/webp'); } catch { return false; }
}

/** Draws a decoded image to a canvas of its natural size (fallback for SVGs without one). */
export function imageToCanvas(img, fallback = {}) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || fallback.w || 512;
  c.height = img.naturalHeight || fallback.h || Math.round(c.width * 0.75);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** Converts to jpg/png/webp. JPG gets a white background where the image is transparent. */
export async function convert(blob, to, quality = 0.92, fallback) {
  if (!to || to === 'original') return blob;
  const { img, revoke } = await loadImage(blob);
  try {
    let c = imageToCanvas(img, fallback);
    if (to === 'jpg') {
      const flat = document.createElement('canvas');
      flat.width = c.width; flat.height = c.height;
      const g = flat.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(c, 0, 0);
      c = flat;
    }
    return await canvasToBlob(c, to, quality);
  } finally { revoke(); }
}

/**
 * Prepares files for saving.
 *   jobs: [{ url, stem, ext, w, h }]
 *   opts: { convertTo, quality, zip, zipName }
 * → { files: [{ blob, name }], failed: [url] }
 */
export async function prepare(jobs, opts, onProgress = () => {}) {
  const out = [], failed = [];
  let done = 0;
  const one = async job => {
    try {
      let blob = await fetchImage(job.url);
      blob = await convert(blob, opts.convertTo, opts.quality, job);
      const ext = opts.convertTo && opts.convertTo !== 'original' ? opts.convertTo : job.ext || extFromMime(blob.type) || 'jpg';
      out.push({ i: job.i, blob, name: `${job.stem}.${ext}` });
    } catch (e) {
      failed.push(job.url);
    }
    onProgress(++done / jobs.length);
  };
  // A few at a time: fast, without flooding the site.
  const queue = jobs.map((j, i) => ({ ...j, i }));
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => { while (queue.length) await one(queue.shift()); }));
  out.sort((a, b) => a.i - b.i);
  if (opts.zip && out.length) {
    // ZIP names must be unique even where only the converted extension now collides.
    const seen = new Set();
    const entries = await Promise.all(out.map(async f => {
      let name = f.name, n = 1;
      while (seen.has(name.toLowerCase())) name = f.name.replace(/(\.\w+)?$/, ` (${++n})$1`);
      seen.add(name.toLowerCase());
      return { name, bytes: new Uint8Array(await f.blob.arrayBuffer()) };
    }));
    return { files: [{ blob: makeZip(entries), name: opts.zipName || 'images.zip' }], failed };
  }
  return { files: out.map(({ blob, name }) => ({ blob, name })), failed };
}

/** Saves a blob through an <a download> link (Safari, which has no downloads API). */
export function saveWithLink(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.split('/').pop();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
