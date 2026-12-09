// Image list helpers shared by the pages and the background: smart filter, duplicates,
// filtering, sorting and file names. Pure functions, no browser APIs.

const pad = n => String(n).padStart(2, '0');
export const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Smart filter: what an image probably is, from its format, size and shape. */
export function kindOf(it) {
  const { w, h, format, source } = it;
  const max = Math.max(w || 0, h || 0), min = Math.min(w || 0, h || 0);
  if (format === 'ico' || (source === 'other' && /icon/i.test(it.alt || ''))) return 'icon';
  if (max && max <= 96) return 'icon';
  if (format === 'svg') return max && max <= 256 ? 'icon' : 'graphic';
  if (format === 'png' || format === 'gif' || format === 'bmp') return min >= 300 && format !== 'gif' && w / h > 0.4 && w / h < 2.5 && (it.bytes || 0) / (w * h) > 1 ? 'photo' : 'graphic';
  if (!max) return 'photo'; // not loaded yet: most unknown-format images are photos
  return min >= 120 ? 'photo' : 'graphic';
}

// Query parameters that only choose a size/format/quality of the same image.
const SIZE_PARAMS = /^(w|h|width|height|size|s|q|quality|fit|crop|auto|fm|format|f|dpr|resize|ixlib|ixid|cs|im|rect|sz|ssl|strip|v)$/i;
const GENERIC = /^(image|img|photo|picture|pic|default|index|thumb|thumbnail|large|medium|small|original|full|avatar|logo|icon|\d+)$/i;

/** Key under which smaller copies of the same image group together (srcset sizes, thumbnails). */
export function dupKey(url) {
  if (url.startsWith('data:')) return url.length > 2000 ? url.slice(0, 2000) : url;
  let u;
  try { u = new URL(url); } catch { return url; }
  const onlySizeParams = [...u.searchParams.keys()].every(k => SIZE_PARAMS.test(k));
  const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '').toLowerCase();
  const stem = seg.replace(/\.[a-z0-9]{2,5}$/, '')
    .replace(/^\d+px-/, '')                       // Wikimedia thumbnails: 220px-File.jpg
    .replace(/[-_.](\d{2,5}x\d{0,5}|\d{0,5}x\d{2,5})$/, '') // name-300x200
    .replace(/[-_]?@\dx$/, '')                     // name@2x
    .replace(/[-_](scaled|thumb|thumbnail|small|medium|large|xl|lg|md|sm)$/, '');
  if (stem.length >= 6 && !GENERIC.test(stem)) return `${u.hostname.split('.').slice(-2).join('.')}|${stem}`;
  return onlySizeParams ? u.origin + u.pathname : url;
}

/** Collapses copies of the same image to the largest one (it keeps the earliest position). */
export function dedupe(items) {
  const groups = new Map();
  for (const it of items) {
    const k = dupKey(it.url);
    const g = groups.get(k);
    if (!g) { groups.set(k, { best: it, order: it.order, n: 1 }); continue; }
    g.n++;
    g.order = Math.min(g.order, it.order);
    if ((it.w || 0) * (it.h || 0) > (g.best.w || 0) * (g.best.h || 0)) g.best = it;
  }
  return [...groups.values()].map(g => ({ ...g.best, order: g.order, copies: g.n }));
}

function urlMatcher(q) {
  q = (q || '').trim();
  if (!q) return null;
  const re = q.match(/^\/(.+)\/([a-z]*)$/);
  if (re) { try { const r = new RegExp(re[1], re[2].includes('i') ? re[2] : re[2] + 'i'); return s => r.test(s); } catch { /* fall through */ } }
  const words = q.toLowerCase().split(/\s+/);
  return s => { s = s.toLowerCase(); return words.every(w => w.startsWith('-') && w.length > 1 ? !s.includes(w.slice(1)) : s.includes(w)); };
}

/** Applies the filter settings and sort; returns the images to show. */
export function filterSort(items, s, query = '') {
  const match = urlMatcher(query);
  let list = s.hideDuplicates ? dedupe(items) : items.slice();
  const minW = +s.minWidth || 0, minH = +s.minHeight || 0, maxW = +s.maxWidth || 0, maxH = +s.maxHeight || 0;
  list = list.filter(it => {
    if (it.broken) return false;
    if (!s.sources.includes(it.source)) return false;
    const known = it.w > 0 && it.h > 0;
    if (s.hideTiny && known && (it.w <= 16 || it.h <= 16)) return false;
    if ((minW || minH) && !known) return false;
    if (known && (it.w < minW || it.h < minH || (maxW && it.w > maxW) || (maxH && it.h > maxH))) return false;
    if (s.formats.length && !s.formats.includes(it.format || 'other')) return false;
    if (s.kinds.length && !s.kinds.includes(kindOf(it))) return false;
    if (match && !match([it.url.startsWith('data:') ? 'data:' + (it.format || '') : it.url, it.alt].filter(Boolean).join(' '))) return false;
    return true;
  });
  const by = {
    position: (a, b) => a.order - b.order,
    size: (a, b) => (b.w * b.h) - (a.w * a.h) || a.order - b.order,
    type: (a, b) => (a.format || 'zzz').localeCompare(b.format || 'zzz') || a.order - b.order,
    name: (a, b) => baseName(a.url).localeCompare(baseName(b.url), undefined, { numeric: true }) || a.order - b.order,
  }[s.sort] || ((a, b) => a.order - b.order);
  return list.sort(by);
}

// ------------------------------------------------------------------ file names

export function clean(s, max = 120) {
  return String(s || '').replace(/[\u0000-\u001f\u007f\\/:*?"<>|~]+/g, ' ').replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '').slice(0, max).trim();
}

const EXT_OF = { jpg: 'jpg', png: 'png', gif: 'gif', webp: 'webp', avif: 'avif', svg: 'svg', ico: 'ico', bmp: 'bmp' };
const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/bmp': 'bmp', 'image/tiff': 'tif', 'image/heic': 'heic' };
export const extFromMime = m => MIME_EXT[(m || '').split(';')[0].trim().toLowerCase()] || null;

/** The image's own name, without extension ("image" when it has none). */
export function baseName(url) {
  if (url.startsWith('data:')) return url.startsWith('data:image/svg') ? 'vector' : 'image';
  try {
    const u = new URL(url);
    let seg = u.pathname.split('/').filter(Boolean).pop() || '';
    try { seg = decodeURIComponent(seg); } catch { /* keep encoded */ }
    seg = seg.replace(/\.[A-Za-z0-9]{2,5}$/, '');
    return clean(seg, 100) || clean(u.hostname.replace(/^www\./, ''), 60) || 'image';
  } catch { return 'image'; }
}

/** Extension from the URL itself, if it has one. */
export function urlExt(url) {
  if (url.startsWith('data:')) return extFromMime(url.slice(5, url.search(/[;,]/)));
  try {
    const m = new URL(url).pathname.match(/\.([A-Za-z0-9]{2,5})$/);
    const e = m?.[1].toLowerCase();
    return e === 'jpeg' || e === 'jfif' ? 'jpg' : e && /^(jpg|png|gif|webp|avif|svg|ico|bmp|tiff?|heic|apng)$/.test(e) ? e : null;
  } catch { return null; }
}

function vars(page, extra = {}) {
  let domain = '';
  try { domain = new URL(page.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
  return { domain, title: clean(page.title, 80) || domain, date: today(), ...extra };
}
const fill = (tpl, v) => tpl.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));

/** Sub-folder of the downloads folder for this page ('' for none). */
export function folderFor(s, page) {
  if (!s.folder?.trim()) return '';
  const v = vars(page);
  return fill(s.folder, v).replace(/\\/g, '/').split('/').map(p => clean(p, 80)).filter(p => p && p !== '..' && p !== '.').join('/');
}

/**
 * File names (without folder) for a batch, unique within it. `ext` of each item is the
 * extension to use when known ('' leaves it to the browser/fetch step).
 */
export function namesFor(items, s, page, convertTo = s.convertTo) {
  const digits = String(items.length).length;
  const used = new Map();
  return items.map((it, i) => {
    // Images embedded in the page have no file name: use their label when they have one.
    const own = it.url.startsWith('data:') && clean(it.alt, 60) ? clean(it.alt, 60) : baseName(it.url);
    const v = vars(page, { name: own, n: String(i + 1).padStart(Math.max(2, digits), '0'), width: it.w || '', height: it.h || '', alt: clean(it.alt, 60) });
    let stem = s.naming === 'pattern' && s.pattern?.trim() ? clean(fill(s.pattern, v), 150) : v.name;
    stem ||= 'image';
    const ext = convertTo && convertTo !== 'original' ? convertTo : urlExt(it.url) || EXT_OF[it.format] || '';
    const key = `${stem}.${ext}`.toLowerCase();
    const n = (used.get(key) || 0) + 1;
    used.set(key, n);
    if (n > 1) stem += ` (${n})`;
    return { stem, ext };
  });
}

export function zipName(page) {
  const v = vars(page);
  return `${clean(v.title, 80) || v.domain || 'images'} images.zip`;
}

export function formatBytes(b) {
  if (!b) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
