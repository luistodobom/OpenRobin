// Page side of the background message API (see background.js → API).
export async function api(name, ...args) {
  let res;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { res = await chrome.runtime.sendMessage({ api: name, args }); break; } catch (e) {
      // The service worker may be starting up: retry briefly.
      if (attempt === 2) throw e;
      await new Promise(r => setTimeout(r, 150));
    }
  }
  if (!res) throw new Error('ReadRSS isn’t responding. Try again.');
  if (!res.ok) {
    const e = new Error(res.error.message);
    Object.assign(e, res.error);
    throw e;
  }
  return res.result;
}

// Events from the background: { changed } after data changes, { refreshing } around refreshes.
export function onEvent(fn) {
  chrome.runtime.onMessage.addListener(msg => { if (msg?.event) fn(msg); });
}

import { originPattern } from '../lib/access.js';
export { originPattern };

// Ask for access to the sites of these URLs. Must be the first await in a click handler
// (browsers only show the prompt during a user gesture).
export async function requestAccess(urls) {
  const origins = [...new Set(urls.map(originPattern))];
  if (!chrome.permissions?.request) return true;
  try {
    if (await chrome.permissions.contains({ origins })) return true;
    return await chrome.permissions.request({ origins });
  } catch { return true; } // let the fetch decide (Safari manages site access itself)
}

export function requestAccessSync(urls) {
  // Variant that calls permissions.request synchronously (Firefox requires that the call
  // happens directly in the event handler, before any await).
  const origins = [...new Set(urls.map(originPattern))];
  if (!chrome.permissions?.request) return Promise.resolve(true);
  try { return chrome.permissions.request({ origins }).catch(() => true); } catch { return Promise.resolve(true); }
}

export function timeAgo(t, now = Date.now()) {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
}

export const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Small square site icon: the feed's own icon, else the site's /favicon.ico, else a letter tile.
export function favicon(feed, size = 16) {
  const letter = esc(((feed.title || feed.feedTitle || '?').trim()[0] || '?').toUpperCase());
  let src = '';
  try { src = new URL('/favicon.ico', feed.siteUrl || feed.url).href; } catch {}
  return `<span class="fav" style="--s:${size}px" data-letter="${letter}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
}

// Inline onerror handlers are blocked by the extension CSP, so broken icons are removed here.
export function wireImages(root = document) {
  for (const img of root.querySelectorAll('.fav img:not([data-w])')) {
    img.dataset.w = 1;
    const drop = () => img.remove();
    img.addEventListener('error', drop);
    const ok = () => { if (img.naturalWidth < 2) drop(); else img.classList.add('ok'); };
    img.addEventListener('load', ok);
    if (img.complete) img.naturalWidth ? ok() : drop();
  }
}

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
