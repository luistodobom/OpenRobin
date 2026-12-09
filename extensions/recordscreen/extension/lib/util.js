export const pad = n => String(n).padStart(2, '0');
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function formatDate(d) {
  d = new Date(d);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function formatTime(d, sep = '.') {
  d = new Date(d);
  return `${pad(d.getHours())}${sep}${pad(d.getMinutes())}${sep}${pad(d.getSeconds())}`;
}
export function formatDateTime(d) {
  return new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
/** 75.4 → "1:15"; 3725 → "1:02:05". With `tenths`, "1:15.4". */
export function formatDuration(sec, tenths = false) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = Math.floor(sec % 60);
  const t = tenths ? `.${Math.floor((sec % 1) * 10)}` : '';
  return (h ? `${h}:${pad(m)}` : `${m}`) + `:${pad(s)}${t}`;
}
export function formatBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

function slug(s, max = 80) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, max).replace(/-+$/, '');
}

export function buildFilename(template, rec, ext) {
  let host = '';
  try { host = new URL(rec.url).hostname; } catch { /* not a web page */ }
  const vars = {
    title: slug(rec.title) || 'recording',
    domain: slug(host) || 'screen',
    date: formatDate(rec.createdAt),
    time: formatTime(rec.createdAt),
    timestamp: String(Math.floor(rec.createdAt / 1000)),
  };
  let name = (template || 'recording-{date}-{time}').replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
  name = name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 180) || 'recording';
  return `${name}.${ext}`;
}

export function extFor(mime) {
  if (/mp4/.test(mime)) return 'mp4';
  if (/gif/.test(mime)) return 'gif';
  if (/wav/.test(mime)) return 'wav';
  if (/^audio\/webm/.test(mime)) return 'weba';
  if (/^audio\/mp4/.test(mime)) return 'm4a';
  return 'webm';
}
