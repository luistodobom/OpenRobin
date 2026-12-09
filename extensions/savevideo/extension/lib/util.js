// Small shared helpers: names, sizes, durations, file names.

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function formatBytes(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

export function formatDuration(s) {
  if (!s || !isFinite(s)) return '';
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export function qualityLabel(v) {
  if (v.height) return `${v.height}p${v.frameRate > 30.5 ? Math.round(v.frameRate) : ''}`;
  if (v.bandwidth) return `${Math.round(v.bandwidth / 1000)} kbps`;
  return 'Default';
}

/** A safe file name (no folders, no characters Windows/macOS reject), without extension. */
export function safeName(s, fallback = 'video') {
  const clean = String(s || '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*​-‏‪-‮]+/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
  return (clean || fallback).slice(0, 140).trim();
}

export function buildFilename(template, { title, quality, url, pageUrl }) {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  let host = '';
  try { host = new URL(pageUrl || url).hostname.replace(/^www\./, ''); } catch {}
  const name = (template || '{title}')
    .replaceAll('{title}', title || '')
    .replaceAll('{quality}', quality || '')
    .replaceAll('{site}', host)
    .replaceAll('{date}', `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)
    .replaceAll('{time}', `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`);
  return safeName(name.replace(/\(\s*\)|\[\s*\]/g, ''), safeName(title, 'video'));
}

/** Folder + name for chrome.downloads (folder relative to the downloads folder). */
export function downloadPath(directory, filename) {
  const dir = String(directory || '').split(/[\\/]+/).map(p => safeName(p, '')).filter(Boolean).join('/');
  return dir ? `${dir}/${filename}` : filename;
}

export function hostOf(u) { try { return new URL(u).hostname; } catch { return ''; } }

/** Sites where nothing is detected: YouTube (store policy; its player streams in pieces) + the user's list. */
const BLOCKED = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|googlevideo\.com)$/i;
export function isBlockedHost(host) { return BLOCKED.test(host || ''); }
export function isIgnoredHost(host, ignored) {
  if (!host) return false;
  const list = String(ignored || '').split(/[\s,]+/).map(s => s.trim().toLowerCase().replace(/^\*\.|^https?:\/\/|\/.*$/g, '')).filter(Boolean);
  return list.some(h => host === h || host.endsWith(`.${h}`));
}

const isFile = i => i.kind === 'video' || i.kind === 'audio';
/** Name of a file item from its URL (or Content-Disposition), without the extension. */
export function fileNameOf(item) {
  let n = item.fileName || '';
  if (!n && isFile(item)) { try { n = decodeURIComponent(new URL(item.url).pathname.split('/').pop() || ''); } catch {} }
  return n.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_+]+/g, ' ').trim();
}
/**
 * Title shown for an item and used for its file name. The page title, unless the item is a
 * plain file and the page lists several of them (an album, a podcast feed), or is audio with a
 * file name of its own: then the file's own name tells them apart.
 */
export function itemTitle(meta, item, items = []) {
  if (item.title) return item.title;
  const base = meta?.title || meta?.tabTitle || '';
  const own = fileNameOf(item);
  const several = items.filter(i => isFile(i) && !i.hidden).length > 1;
  if (own && (!base || (isFile(item) && several) || (item.kind === 'audio' && item.fileName))) return own;
  return base || own || 'Video';
}
/** Two URLs of the same file (a page link and the CDN it redirects to). */
export function sameFile(a, b) {
  if (!isFile(a) || !isFile(b)) return false;
  const name = u => { try { return new URL(u).pathname.split('/').pop(); } catch { return ''; } };
  const na = name(a.url);
  return na.length >= 8 && /\.[a-z0-9]{2,5}$/i.test(na) && na === name(b.url);
}
