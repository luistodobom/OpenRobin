// Finds the images of a tab by injecting agent.js into all of its frames.
// Works from the popup, the side panel, a tab page and the background.

export class NeedsAccess extends Error {
  constructor(origin, host) { super(`SaveImages needs permission to read ${host || 'this site'}.`); this.name = 'NeedsAccess'; this.origin = origin; this.host = host; }
}

const RESTRICTED = /^(chrome|edge|about|moz-extension|chrome-extension|safari-web-extension|view-source|devtools):|^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org)/;

export function canScan(url) {
  return !!url && !RESTRICTED.test(url);
}

export function originPattern(url) {
  try { const u = new URL(url); return u.protocol === 'file:' ? 'file:///*' : `${u.protocol}//${u.hostname}/*`; } catch { return null; }
}

async function inject(tabId, func, args = [], allFrames = true) {
  await chrome.scripting.executeScript({ target: { tabId, allFrames }, files: ['agent.js'] });
  return chrome.scripting.executeScript({ target: { tabId, allFrames }, func, args });
}

function accessError(e, tab) {
  const msg = String(e?.message || e);
  if (!/permission|cannot access|Missing host|not allowed/i.test(msg)) return e;
  if (/chrome:\/\/|extensions gallery|web store|cannot be scripted/i.test(msg)) return new Error('Extensions can’t read this page.');
  // Without access the browser doesn't even tell us the tab's address: then only
  // "all sites" can be asked for.
  if (!tab?.url) return new NeedsAccess('<all_urls>', null);
  if (!/^(https?|file):/.test(tab.url)) return e;
  return new NeedsAccess(originPattern(tab.url), new URL(tab.url).hostname || 'local files');
}

/** → { items, page: { url, title }, tabId } with items in page order (top frame first). */
export async function scanTab(tab) {
  if (!canScan(tab.url ?? 'https://x/')) throw new Error(`${tab.url?.split(':')[0] === 'file' ? 'This file' : 'This page'} can’t be read by extensions.`);
  let results;
  try {
    results = await inject(tab.id, () => globalThis.__saveImages.collect());
  } catch (e) { throw accessError(e, tab); }
  const items = [], seen = new Set();
  let page = { url: tab.url || '', title: tab.title || '' };
  // Top frame first, then the others in frame order.
  results.sort((a, b) => (a.frameId === 0 ? -1 : b.frameId === 0 ? 1 : 0));
  for (const r of results) {
    const res = r.result;
    if (!res) continue;
    if (r.frameId === 0) page = { url: res.page.url, title: res.page.title };
    for (const it of res.items) {
      if (seen.has(it.url)) continue;
      seen.add(it.url);
      items.push({ ...it, frameId: r.frameId, order: items.length, tabId: tab.id });
    }
  }
  return { items, page, tabId: tab.id };
}

export async function locateOnPage(item) {
  await chrome.scripting.executeScript({ target: { tabId: item.tabId, frameIds: [item.frameId] }, files: ['agent.js'] });
  const [r] = await chrome.scripting.executeScript({ target: { tabId: item.tabId, frameIds: [item.frameId] }, func: ref => globalThis.__saveImages.locate(ref), args: [item.ref] });
  return r?.result;
}

/** Scrolls the page once so lazy-loaded images load (top frame only). */
export async function loadMore(tab) {
  try {
    const [r] = await inject(tab.id, () => globalThis.__saveImages.loadMore(), [], false);
    return r?.result;
  } catch (e) { throw accessError(e, tab); }
}
