// Background: right-click menus, saving (downloads, conversion, ZIP), area capture.
import { getSettings, SEARCH_ENGINES } from './lib/settings.js';
import { initThemeIcon } from './lib/theme-icon.js';
import { namesFor, folderFor, zipName, today, clean } from './lib/images.js';
import { originsFor } from './lib/save.js';
import { scanTab } from './lib/scan.js';
import { BROWSER, CAN_DOWNLOAD, IS_CHROME } from './lib/platform.js';

initThemeIcon();

// ---------------------------------------------------------------- DOM work
// Fetching, decoding and encoding images needs a DOM: Chrome's service worker has none, so it
// goes to an offscreen document; Firefox's background is an event page and does it here.
let offscreenReady = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  offscreenReady ||= chrome.offscreen.createDocument({
    url: 'pages/offscreen.html', reasons: ['BLOBS', 'DOM_PARSER'],
    justification: 'Convert images and build ZIP files, then hand them to the downloads API as blob URLs.',
  }).catch(async e => { if (!(await chrome.offscreen.hasDocument())) throw e; }).finally(() => { offscreenReady = null; });
  await offscreenReady;
}
async function domTask(msg) {
  if (chrome.offscreen) {
    await ensureOffscreen();
    const res = await chrome.runtime.sendMessage({ ...msg, target: 'offscreen' });
    if (res?.error) throw new Error(res.error);
    return res;
  }
  const { runTask } = await import('./pages/offscreen-tasks.js');
  return runTask(msg);
}
function revokeLater(urls) {
  setTimeout(() => domTask({ type: 'revoke', urls }).catch(() => {}), 60000);
}

// ---------------------------------------------------------------- downloads
// Chrome: our downloads get their folder and name here, so an image whose URL has no
// extension still gets the right one (Chrome works it out from the file's type).
// (Once a listener exists, Chrome also ignores the filename given to downloads.download()
// unless the listener suggests it, so every download of ours is registered here.)
const wanted = new Map(); // url -> { path } | { stem, folder, ext }
if (chrome.downloads?.onDeterminingFilename) {
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    const w = item.byExtensionId === chrome.runtime.id && (wanted.get(item.url) || wanted.get(item.finalUrl));
    if (!w) return suggest();
    wanted.delete(item.url);
    if (w.path) return suggest({ filename: w.path, conflictAction: 'uniquify' });
    const fromBrowser = (item.filename.match(/\.([A-Za-z0-9]{2,5})$/) || [])[1];
    const ext = w.ext || (fromBrowser && fromBrowser.toLowerCase() !== 'htm' ? fromBrowser.toLowerCase().replace('jpeg', 'jpg') : 'jpg');
    suggest({ filename: `${w.folder ? w.folder + '/' : ''}${w.stem}.${ext}`, conflictAction: 'uniquify' });
  });
}

async function download(url, path, { saveAs = false, incognito = false } = {}) {
  const opts = { url, saveAs, conflictAction: 'uniquify' };
  if (path) { opts.filename = path; if (!wanted.has(url)) wanted.set(url, { path }); }
  if (BROWSER === 'firefox' && incognito) opts.incognito = true;
  // Chrome can briefly refuse while another download dialog is open: retry once.
  try { return await chrome.downloads.download(opts); } catch (e) {
    await new Promise(r => setTimeout(r, 400));
    return chrome.downloads.download(opts);
  }
}

const progress = (job, pct, extra = {}) => chrome.runtime.sendMessage({ type: 'save-progress', job, pct, ...extra }).catch(() => {});

/**
 * Saves images. items: [{ url, w, h, format, alt }], page: { url, title }.
 * opts (from settings, may be overridden): convertTo, quality, zip, folder, naming, pattern, saveAs.
 * → { saved, failed, needsAccess? }
 */
export async function saveImages(items, page, overrides = {}, { job = Date.now(), incognito = false } = {}) {
  const s = { ...(await getSettings()), ...overrides };
  if (!items.length) return { saved: 0, failed: 0 };
  const folder = folderFor(s, page);
  const names = namesFor(items, s, page);
  const zip = s.zip && items.length > 1;
  const direct = s.convertTo === 'original' && !zip;

  if (direct) {
    // The browser downloads straight from the site: no extra permission needed.
    let saved = 0, failed = 0;
    for (let i = 0; i < items.length; i++) {
      const { stem, ext } = names[i];
      const finalExt = ext || (IS_CHROME ? '' : 'jpg');
      wanted.set(items[i].url, { stem, folder, ext });
      try {
        await download(items[i].url, finalExt ? `${folder ? folder + '/' : ''}${stem}.${finalExt}` : undefined, { saveAs: s.saveAs && items.length === 1, incognito });
        saved++;
      } catch { failed++; wanted.delete(items[i].url); }
      progress(job, (i + 1) / items.length);
    }
    return { saved, failed };
  }

  // Converting or zipping reads the bytes, which needs access to the images' sites.
  const origins = originsFor(items.map(i => i.url));
  if (origins.length && !(await chrome.permissions.contains({ origins }))) return { saved: 0, failed: 0, needsAccess: origins };
  const jobs = items.map((it, i) => ({ url: it.url, stem: names[i].stem, ext: names[i].ext, w: it.w, h: it.h }));
  const res = await domTask({ type: 'prepare', job, jobs, opts: { convertTo: s.convertTo, quality: s.quality, zip, zipName: zipName(page) } });
  for (const f of res.files) await download(f.url, `${folder ? folder + '/' : ''}${f.name}`, { saveAs: s.saveAs && res.files.length === 1, incognito });
  revokeLater(res.files.map(f => f.url));
  return { saved: zip ? (res.files.length ? items.length - res.failed.length : 0) : res.files.length, failed: res.failed.length, zip };
}

// ---------------------------------------------------------------- area capture
export async function captureArea(tab) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['agent.js'] });
  const [{ result: r } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.__saveImages.selectArea() });
  if (!r) return { cancelled: true };
  const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const name = `${clean(r.title, 60) || 'area'} ${today()}.png`;
  if (!CAN_DOWNLOAD) {
    // Safari: show it in the editor, which saves through a link.
    pendingCapture = { shot, rect: r, name };
    await chrome.tabs.create({ url: 'pages/studio.html?capture=1', openerTabId: tab.id });
    return { opened: true };
  }
  const res = await domTask({ type: 'crop', shot, rect: r });
  const s = await getSettings();
  const folder = folderFor(s, { url: r.url, title: r.title });
  await download(res.url, `${folder ? folder + '/' : ''}${name}`, { saveAs: s.saveAs, incognito: tab.incognito });
  revokeLater([res.url]);
  return { saved: 1, w: res.w, h: res.h };
}
let pendingCapture = null;

// ---------------------------------------------------------------- right-click menus
function createMenus() {
  chrome.contextMenus.removeAll(() => {
    const img = ['image'];
    chrome.contextMenus.create({ id: 'save-jpg', title: 'Save image as JPG', contexts: img });
    chrome.contextMenus.create({ id: 'save-png', title: 'Save image as PNG', contexts: img });
    if (BROWSER !== 'safari') chrome.contextMenus.create({ id: 'save-webp', title: 'Save image as WebP', contexts: img });
    chrome.contextMenus.create({ id: 'edit', title: 'Edit image…', contexts: img });
    chrome.contextMenus.create({ id: 'search', title: 'Search image with Google Lens', contexts: img });
    chrome.contextMenus.create({ id: 'sep', type: 'separator', contexts: img });
    chrome.contextMenus.create({ id: 'all', title: 'Show all images on this page', contexts: ['page', 'image', 'link', 'action'] });
    chrome.contextMenus.create({ id: 'area', title: 'Capture an area of this page', contexts: ['page', 'action'] });
    syncSearchTitle();
  });
}
async function syncSearchTitle() {
  const { searchEngine } = await getSettings();
  chrome.contextMenus.update('search', { title: `Search image with ${SEARCH_ENGINES[searchEngine]?.label || 'Google Lens'}` }, () => void chrome.runtime.lastError);
}
createMenus(); // on every start: Chrome's incognito instance never gets onInstalled
chrome.storage.onChanged.addListener(c => { if (c.searchEngine) syncSearchTitle(); });

function openStudio(src, tab, extra = '') {
  return chrome.tabs.create({ url: `pages/studio.html?src=${encodeURIComponent(src)}${extra}`, index: tab ? tab.index + 1 : undefined, openerTabId: tab?.id });
}

async function onMenu(info, tab) {
  const src = info.srcUrl;
  if (info.menuItemId === 'all') return chrome.tabs.create({ url: `pages/images.html?tab=${tab.id}`, index: tab.index + 1, openerTabId: tab.id });
  if (info.menuItemId === 'area') return captureArea(tab).catch(e => console.warn('area capture', e));
  if (!src) return;
  if (info.menuItemId === 'search') {
    const { searchEngine } = await getSettings();
    if (/^https?:/.test(src)) return chrome.tabs.create({ url: (SEARCH_ENGINES[searchEngine] || SEARCH_ENGINES.google).url(src), index: tab.index + 1, openerTabId: tab.id });
    return openStudio(src, tab, '&nosearch=1');
  }
  if (info.menuItemId === 'edit') return openStudio(src, tab);
  const to = String(info.menuItemId).replace('save-', '');
  if (!CAN_DOWNLOAD) return openStudio(src, tab, `&to=${to}`); // Safari: the editor saves through a link
  // Reading the image needs access to its site. A right-click counts as permission for the
  // page's own site; for images from elsewhere ask now, or let the editor page ask.
  const origins = originsFor([src]);
  let ok = !origins.length || await chrome.permissions.contains({ origins });
  if (!ok) ok = await chrome.permissions.request({ origins }).catch(() => false);
  if (!ok) return openStudio(src, tab, `&to=${to}`);
  const res = await saveImages([{ url: src, w: 0, h: 0 }], { url: info.pageUrl || tab.url, title: tab.title }, { convertTo: to, zip: false }, { incognito: tab.incognito })
    .catch(e => ({ error: e }));
  if (res.error || res.failed || res.needsAccess) openStudio(src, tab, `&to=${to}`);
}
chrome.contextMenus.onClicked.addListener(onMenu);

// ---------------------------------------------------------------- messages
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target === 'offscreen') return; // for the offscreen document
  if (msg.type === 'save') {
    saveImages(msg.items, msg.page, msg.overrides, { job: msg.job, incognito: msg.incognito })
      .then(sendResponse, e => sendResponse({ error: String(e.message || e) }));
    return true;
  }
  if (msg.type === 'area') {
    chrome.tabs.get(msg.tabId).then(captureArea).then(sendResponse, e => sendResponse({ error: String(e.message || e) }));
    return true;
  }
  if (msg.type === 'download') { // from extension pages, so the file name goes through the listener above
    download(msg.url, msg.path, { saveAs: msg.saveAs, incognito: msg.incognito }).then(id => sendResponse({ id }), e => sendResponse({ error: String(e.message || e) }));
    return true;
  }
  if (msg.type === 'take-capture') { sendResponse(pendingCapture); pendingCapture = null; return; }
});

// Hooks for the automated tests (headless can't click the toolbar button).
globalThis.siSave = saveImages;
globalThis.siCaptureArea = captureArea;
globalThis.siMenu = onMenu;
globalThis.siScan = async tabId => scanTab(await chrome.tabs.get(tabId));
