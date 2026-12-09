// SaveVideo background: detects media as pages load it, keeps a list per tab, shows the count
// on the toolbar button, and runs downloads (direct files through the browser's downloads,
// streams through the engine in the host document, see lib/host.js).
import { getSettings } from './lib/settings.js';
import { initThemeIcon } from './lib/theme-icon.js';
import { parseMaster, parseMedia, isMaster } from './lib/hls.js';
import { parseMPD } from './lib/dash.js';
import { BROWSER, CAN_OFFSCREEN, CAN_DOWNLOAD, CAN_SET_REFERER } from './lib/platform.js';
import { buildFilename, downloadPath, hostOf, isBlockedHost, isIgnoredHost, itemTitle, qualityLabel, safeName, sameFile } from './lib/util.js';

initThemeIcon();

let settings = null;
const settingsReady = getSettings().then(s => { settings = s; });
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'sync') return;
  getSettings().then(s => { settings = s; if (c.badge) for (const id of tabs.keys()) updateBadge(id); });
});

// ---------------------------------------------------------------- per-tab state
// tabId → { items: [], children: Set(url), meta: { title, thumb, url }, incognito }
// Mirrored to storage.session (memory only, never written to disk) so a restarted service
// worker and the popup see the same list.
const tabs = new Map();
const ready = (async () => {
  const all = await chrome.storage.session.get(null).catch(() => ({}));
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('tab:')) continue;
    tabs.set(Number(k.slice(4)), { ...v, children: new Set(v.children || []), pending: [] });
  }
  if (all.jobs) for (const j of all.jobs) jobs.set(j.id, j.state === 'running' || j.state === 'starting' ? { ...j, state: 'error', error: 'Interrupted.' } : j);
})();

function tabState(tabId) {
  let t = tabs.get(tabId);
  if (!t) { t = { items: [], children: [], meta: {}, pending: [] }; t.children = new Set(); tabs.set(tabId, t); }
  return t;
}
const saveTimers = new Map();
function persist(tabId) {
  clearTimeout(saveTimers.get(tabId));
  saveTimers.set(tabId, setTimeout(() => {
    const t = tabs.get(tabId);
    if (!t) { chrome.storage.session.remove(`tab:${tabId}`).catch(() => {}); return; }
    chrome.storage.session.set({ [`tab:${tabId}`]: { items: t.items, children: [...t.children], meta: t.meta, incognito: !!t.incognito } }).catch(() => {});
  }, 150));
  updateBadge(tabId);
}
function clearTab(tabId) {
  tabs.delete(tabId);
  persist(tabId);
}

function updateBadge(tabId) {
  const t = tabs.get(tabId);
  const n = t ? t.items.filter(i => !i.hidden && i.kind !== 'subtitle').length : 0;
  const text = settings?.badge !== false && n ? String(n) : '';
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
}
chrome.action.setBadgeBackgroundColor?.({ color: '#0b57d0' }).catch?.(() => {});
chrome.action.setBadgeTextColor?.({ color: '#ffffff' })?.catch?.(() => {});

chrome.tabs.onRemoved.addListener(tabId => clearTab(tabId));
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  // A new page starts a fresh list. Pages that change their URL in place (players often do,
  // with history.pushState) keep theirs: only a document load (seen in onHeadersReceived) or a
  // move to another site clears it.
  if (info.url) {
    const t = tabs.get(tabId);
    if (t?.meta.url && originOf(t.meta.url) !== originOf(info.url)) clearTab(tabId);
    else if (t?.meta.url) t.meta.url = info.url;
  }
  if (info.title && tabs.has(tabId)) tabs.get(tabId).meta.tabTitle = info.title;
});
const originOf = u => { try { return new URL(u).origin; } catch { return ''; } };
function onDocument(details) {
  if (details.type !== 'main_frame' || details.tabId < 0) return false;
  const type = header(details, 'content-type').toLowerCase();
  if (type && !/html|xml|text\/plain/.test(type)) return false; // a media file opened in the tab
  if (tabs.has(details.tabId)) clearTab(details.tabId);
  return true;
}

// ---------------------------------------------------------------- classification
const HLS_TYPES = /^(application|audio)\/(x-)?(vnd\.apple\.)?mpegurl$/;
const DASH_TYPES = /^application\/dash\+xml$/;
const SEGMENT_TYPES = /^(video\/mp2t|video\/iso\.segment|audio\/iso\.segment|video\/mp2p)$/;
const SEGMENT_EXT = /\.(ts|m4s|m4f|cmfv|cmfa|cmft|fmp4|m4v?s|frag|chk)$/i;
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv|flv|avi|3gp|wmv|mpg|mpeg)$/i;
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|flac|wav|weba|wma)$/i;
const SUB_EXT = /\.(vtt|srt)$/i;
const RANGE_PARAMS = ['range', 'bytestart', 'byteend', 'rn', 'rbuf', 'ump'];

function pathOf(u) { try { return new URL(u).pathname; } catch { return ''; } }
function stripRange(u) {
  try { const x = new URL(u); for (const p of RANGE_PARAMS) x.searchParams.delete(p); x.hash = ''; return x.href; } catch { return u; }
}
function classify(url, type) {
  const p = pathOf(url);
  if (HLS_TYPES.test(type) || /\.m3u8$/i.test(p)) return 'hls';
  if (DASH_TYPES.test(type) || /\.mpd$/i.test(p)) return 'dash';
  if (SEGMENT_TYPES.test(type) || SEGMENT_EXT.test(p)) return null;
  if (/^text\/vtt/.test(type) || SUB_EXT.test(p)) return 'subtitle';
  if (/^video\//.test(type) || (VIDEO_EXT.test(p) && /octet-stream|^$|binary/.test(type))) return 'video';
  if (/^audio\//.test(type) || (AUDIO_EXT.test(p) && /octet-stream|^$|binary/.test(type))) return 'audio';
  return null;
}
const extFrom = (url, type, kind) => {
  const m = /\.([a-z0-9]{2,5})$/i.exec(pathOf(url));
  if (m && (VIDEO_EXT.test(`.${m[1]}`) || AUDIO_EXT.test(`.${m[1]}`) || SUB_EXT.test(`.${m[1]}`))) return m[1].toLowerCase();
  const t = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'video/ogg': 'ogv', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'weba', 'audio/wav': 'wav', 'audio/flac': 'flac', 'text/vtt': 'vtt' }[type];
  return t || (kind === 'audio' ? 'mp3' : kind === 'subtitle' ? 'vtt' : 'mp4');
};

let nextId = 1;
const newId = () => `${Date.now().toString(36)}${(nextId++).toString(36)}`;

function header(details, name) {
  return details.responseHeaders?.find(h => h.name.toLowerCase() === name)?.value || '';
}

// ---------------------------------------------------------------- detection
async function shouldIgnore(tabId, url) {
  await settingsReady;
  const t = tabs.get(tabId);
  const pageHost = hostOf(t?.meta.url || '');
  if (isBlockedHost(hostOf(url)) || isBlockedHost(pageHost)) return true;
  return isIgnoredHost(pageHost, settings.ignoredSites) || isIgnoredHost(hostOf(url), settings.ignoredSites);
}

async function onMedia(details) {
  const { tabId, url } = details;
  if (tabId < 0 || !/^https?:/.test(url)) return;
  if (details.statusCode && details.statusCode !== 200 && details.statusCode !== 206) return;
  const type = header(details, 'content-type').split(';')[0].trim().toLowerCase();
  const kind = classify(url, type);
  if (!kind) return;
  await ready;
  const t = tabState(tabId);
  if (!t.meta.url) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return;
    t.meta.url = tab.url; t.meta.tabTitle = tab.title; t.incognito = tab.incognito;
  }
  if (await shouldIgnore(tabId, url)) return;
  if (kind === 'hls') return addPlaylist(tabId, url, details.initiator || details.documentUrl || t.meta.url);
  if (kind === 'dash') return addManifest(tabId, url);
  if (kind === 'subtitle') {
    if (t.items.some(i => i.kind === 'hls' || i.kind === 'dash')) return; // segments of a stream's subtitles
    return addItem(tabId, { kind: 'subtitle', url, ext: extFrom(url, type, 'subtitle'), mime: type });
  }
  if (kind === 'audio' && !settings.detectAudio) return;
  // Direct file: total size from Content-Range for partial responses.
  const range = /\/(\d+)\s*$/.exec(header(details, 'content-range'));
  const size = range ? Number(range[1]) : Number(header(details, 'content-length')) || 0;
  if (size && size < settings.minSizeKB * 1024) return;
  const disp = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header(details, 'content-disposition'));
  // A file fetched by script (not by a <video>) on a page that plays a stream is that stream's
  // segment source (Vimeo, PeerTube…), not a playable file of its own.
  const viaScript = details.type === 'xmlhttprequest';
  if (viaScript && t.items.some(i => i.kind === 'hls' || i.kind === 'dash')) return;
  addItem(tabId, { kind, url: stripRange(url), size, ext: extFrom(url, type, kind), mime: type, fileName: disp ? decodeURIComponent(disp[1]) : '', viaScript });
}

function addItem(tabId, item) {
  const t = tabState(tabId);
  if (t.children.has(item.url)) return;
  const ex = t.items.find(i => i.url === item.url || sameFile(i, item));
  if (ex) { if (item.size > (ex.size || 0)) { ex.size = item.size; persist(tabId); } return ex; }
  const it = { id: newId(), detectedAt: Date.now(), ...item };
  if (it.kind === 'hls' || it.kind === 'dash') t.items = t.items.filter(i => !i.viaScript);
  t.items.push(it);
  persist(tabId);
  return it;
}

// Files a stream reads its segments from (PeerTube-style byte ranges into one MP4 per quality,
// DASH SegmentBase files, fMP4 init files) are part of that stream, not videos of their own.
function adoptFiles(tabId, urls) {
  const t = tabState(tabId);
  let n = 0;
  for (const u of new Set(urls)) {
    if (!u || !(VIDEO_EXT.test(pathOf(u)) || AUDIO_EXT.test(pathOf(u))) || t.children.has(u)) continue;
    t.children.add(u); n++;
    if (n > 200) break;
  }
  if (!n) return;
  t.items = t.items.filter(i => !((i.kind === 'video' || i.kind === 'audio') && t.children.has(i.url)));
  persist(tabId);
}
const playlistFiles = pl => pl.segments.flatMap(s => [stripRange(s.url), s.map && stripRange(s.map.url)]);

async function fetchText(url, initiator) {
  const res = await fetch(url, { credentials: 'include', cache: 'force-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// HLS: a master playlist becomes one item with its qualities; the media playlists it lists
// are folded into it (players often request them before we finish reading the master).
async function addPlaylist(tabId, url) {
  const t = tabState(tabId);
  if (t.items.some(i => i.url === url)) return;
  if (t.children.has(url)) {
    // A quality of a stream we already list: only note which files it reads.
    if (!t.read?.has(url)) {
      (t.read ||= new Set()).add(url);
      fetchText(url).then(text => adoptFiles(tabId, playlistFiles(parseMedia(text, url)))).catch(() => {});
    }
    return;
  }
  const job = (async () => {
    const text = await fetchText(url);
    if (!/^\s*#EXTM3U/.test(text)) return;
    if (isMaster(text)) {
      const m = parseMaster(text, url);
      const kids = [...m.variants.map(v => v.url), ...m.audios.map(a => a.url), ...m.subs.map(s => s.url)].filter(Boolean);
      for (const k of kids) t.children.add(k);
      t.items = t.items.filter(i => !t.children.has(i.url));
      const best = m.variants.find(v => v.height) || m.variants[0];
      // Duration: read the best variant's playlist (also tells live from VOD).
      let duration = 0, live = false, drm = m.drm;
      try {
        const pl = parseMedia(await fetchText(best.url), best.url);
        duration = pl.duration; live = pl.live; drm ||= pl.drm;
        adoptFiles(tabId, playlistFiles(pl));
      } catch {}
      addItem(tabId, {
        kind: 'hls', url, duration, live, drm,
        variants: m.variants.map((v, i) => ({ id: `v${i}`, url: v.url, height: v.height, width: v.width, bandwidth: v.bandwidth, frameRate: v.frameRate, codecs: v.codecs, audio: v.audio, subs: v.subs, label: v.height ? qualityLabel(v) : (/^mp4a|^ac-3|^ec-3/.test(v.codecs) || !v.codecs && !v.height ? 'Audio' : qualityLabel(v)) })),
        audios: m.audios.filter(a => a.url).map((a, i) => ({ id: `a${i}`, url: a.url, group: a.group, label: a.name || a.lang || `Audio ${i + 1}`, lang: a.lang, default: a.default })),
        subs: m.subs.map((s, i) => ({ id: `s${i}`, url: s.url, group: s.group, label: s.name || s.lang || `Subtitles ${i + 1}`, lang: s.lang })),
      });
    } else {
      // Wait for masters being read in this tab: this playlist may be one of their children.
      await Promise.allSettled(t.pending.filter(p => p !== job));
      if (t.children.has(url)) return;
      const pl = parseMedia(text, url);
      if (!pl.segments.length) return;
      adoptFiles(tabId, playlistFiles(pl));
      addItem(tabId, { kind: 'hls', url, duration: pl.duration, live: pl.live, drm: pl.drm, variants: [{ id: 'v0', url, height: 0, label: 'Default' }], audios: [], subs: [] });
    }
  })().catch(() => {}).finally(() => { t.pending = t.pending.filter(p => p !== job); });
  t.pending.push(job);
  return job;
}

async function addManifest(tabId, url) {
  const t = tabState(tabId);
  if (t.items.some(i => i.url === url)) return;
  try {
    const m = parseMPD(await fetchText(url), url);
    adoptFiles(tabId, [...m.video, ...m.audio].flatMap(r => (r.periods || []).flatMap(p => [p.init?.url, ...(p.segments || []).slice(0, 3).map(x => x.url)])).filter(Boolean).map(stripRange));
    addItem(tabId, {
      kind: 'dash', url, duration: m.duration, live: m.live, drm: m.drm,
      variants: m.video.map(r => ({ id: r.id, height: r.height, width: r.width, bandwidth: r.bandwidth, codecs: r.codecs, label: qualityLabel(r) })),
      audios: m.audio.map((r, i) => ({ id: r.id, label: r.label || r.lang || `Audio ${i + 1}`, lang: r.lang, bandwidth: r.bandwidth })),
      subs: m.text.filter(r => /vtt|ttml|stpp|wvtt/i.test(r.codecs + r.mime) || r.mime.startsWith('text/')).map((r, i) => ({ id: r.id, label: r.label || r.lang || `Subtitles ${i + 1}`, lang: r.lang })),
    });
  } catch {}
}

const FILTER = { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other', 'object', 'main_frame', 'sub_frame'] };
chrome.webRequest.onHeadersReceived.addListener(d => { if (!onDocument(d)) onMedia(d); }, FILTER, ['responseHeaders']);

// Items found in the page itself (<video src>, og:video), sent by the popup when it opens.
async function addDomItems(tabId, scan) {
  await ready;
  const t = tabState(tabId);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) { t.meta.url ||= tab.url; t.meta.tabTitle = tab.title; t.incognito = tab.incognito; }
  if (scan.title) t.meta.title = scan.title;
  if (scan.thumb) t.meta.thumb = scan.thumb;
  for (const m of scan.media || []) {
    if (!/^https?:/.test(m.src) || await shouldIgnore(tabId, m.src)) continue;
    const kind = classify(m.src, m.type || '') || (m.tag === 'audio' ? 'audio' : m.tag === 'video' ? 'video' : null);
    if (kind === 'hls') { await addPlaylist(tabId, m.src); continue; }
    if (kind === 'dash') { await addManifest(tabId, m.src); continue; }
    if (kind !== 'video' && kind !== 'audio') continue;
    if (kind === 'audio' && !settings.detectAudio) continue;
    const it = addItem(tabId, { kind, url: stripRange(m.src), ext: extFrom(m.src, m.type || '', kind), mime: m.type || '', width: m.width, height: m.height, duration: m.duration, fromPage: true });
    if (it && !it.height && m.height) { it.height = m.height; it.width = m.width; }
    if (it && !it.duration && m.duration) it.duration = m.duration;
  }
  persist(tabId);
}

// ---------------------------------------------------------------- jobs
// jobId → { id, tabId, title, kind, state: starting|running|done|error|cancelled, progress, error, files, live }
const jobs = new Map();
let jobsTimer = null;
function publishJobs(now) {
  clearTimeout(jobsTimer);
  const write = () => {
    // Keep the 30 most recent; finished ones older than 30 minutes drop off.
    const list = [...jobs.values()].filter(j => j.state === 'running' || j.state === 'starting' || Date.now() - (j.endedAt || 0) < 30 * 60000).slice(-30);
    chrome.storage.session.set({ jobs: list }).catch(() => {});
  };
  if (now) write(); else jobsTimer = setTimeout(write, 200);
}
function updateJob(id, patch, now) {
  const j = jobs.get(id); if (!j) return;
  Object.assign(j, patch);
  publishJobs(now);
}

// Referer: some video servers only answer requests that come from their own pages. Our requests
// (tabId -1 in Chrome, the host tab elsewhere) get the page's URL as Referer, scoped to the
// video's hosts, for the duration of the job.
let ruleSeq = 1;
async function addRefererRule(pageUrl, urls, tabIds) {
  if (!CAN_SET_REFERER || !/^https?:/.test(pageUrl || '')) return null;
  const domains = [...new Set(urls.map(hostOf).filter(Boolean))];
  if (!domains.length) return null;
  const id = 1000 + (ruleSeq++ % 100000);
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{
      id, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: pageUrl }] },
      condition: { requestDomains: domains, tabIds },
    }] });
    return id;
  } catch { return null; }
}
const removeRule = id => id && chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }).catch(() => {});

// --- host: where the engine runs (offscreen document in Chrome, an extension tab elsewhere)
let hostTabId = null;
let hostReady = null;
async function ensureHost() {
  if (CAN_OFFSCREEN) {
    const ctx = await chrome.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).catch(() => []);
    if (!ctx?.length) {
      try {
        await chrome.offscreen.createDocument({ url: 'pages/host.html', reasons: ['BLOBS'], justification: 'Merge downloaded video segments into one file and save it.' });
      } catch (e) { if (!/single offscreen|already/i.test(String(e))) throw e; }
    }
    await waitForHost();
    return -1;
  }
  if (hostTabId != null && await chrome.tabs.get(hostTabId).catch(() => null)) return hostTabId;
  hostReady = null;
  const tab = await chrome.tabs.create({ url: 'pages/downloads.html?host=1', active: false });
  hostTabId = tab.id;
  await waitForHost();
  return hostTabId;
}
async function waitForHost() {
  for (let i = 0; i < 60; i++) {
    const ok = await chrome.runtime.sendMessage({ target: 'host', type: 'ping' }).catch(() => false);
    if (ok) return;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('The download helper didn’t start.');
}
chrome.tabs.onRemoved.addListener(id => {
  if (id !== hostTabId) return;
  hostTabId = null;
  for (const j of jobs.values()) if (j.state === 'running' || j.state === 'starting') updateJob(j.id, { state: 'error', error: 'The SaveVideo downloads tab was closed.', endedAt: Date.now() }, true);
});

/**
 * Start a download.
 * req: { tabId, itemId | item, choice: { variant, audio, subs, mode: 'video'|'audio'|'subs' }, name? }
 */
async function startDownload(req) {
  await ready; await settingsReady;
  const t = tabs.get(req.tabId);
  const item = req.item || t?.items.find(i => i.id === req.itemId);
  if (!item) throw new Error('This video is no longer listed. Reload the page and try again.');
  if (item.drm) throw new Error('This video is protected (DRM) and can’t be saved.');
  const tab = await chrome.tabs.get(req.tabId).catch(() => null);
  const incognito = !!(tab?.incognito || req.incognito);
  const pageUrl = req.pageUrl || t?.meta.url || tab?.url || '';
  const choice = req.choice || {};
  const mode = choice.mode || (item.kind === 'audio' ? 'audio' : item.kind === 'subtitle' ? 'subs' : 'video');
  const variant = item.variants?.find(v => v.id === choice.variant) || item.variants?.[0];
  const quality = mode === 'video' && variant?.height ? qualityLabel(variant) : mode === 'audio' && item.variants ? 'audio' : '';
  const title = req.name || itemTitle(t?.meta, item, t?.items);
  const base = req.name ? safeName(req.name) : buildFilename(settings.filenameTemplate, { title, quality, url: item.url, pageUrl });
  const id = newId();
  const job = { id, tabId: req.tabId, title, filename: base, kind: item.kind, mode, quality, pageUrl, url: item.url, thumb: t?.meta.thumb || req.thumb || '', state: 'starting', progress: null, startedAt: Date.now(), live: !!item.live, incognito, itemId: item.id };
  jobs.set(id, job);
  publishJobs(true);

  try {
    if (item.kind === 'video' || item.kind === 'audio' || item.kind === 'subtitle') {
      const filename = `${base}.${item.ext || 'mp4'}`;
      if (CAN_DOWNLOAD) {
        const rule = await addRefererRule(pageUrl, [item.url], [-1]);
        const opts = { url: item.url, filename: downloadPath(settings.directory, filename), saveAs: !!settings.saveAs, conflictAction: 'uniquify' };
        if (BROWSER === 'firefox' && incognito) opts.incognito = true; // keep it out of the normal downloads list
        const dlId = await chrome.downloads.download(opts);
        updateJob(id, { state: 'running', downloadId: dlId, ruleId: rule, files: [{ name: filename }] }, true);
        return { jobId: id };
      }
      // Safari: no downloads API; the host tab fetches the file and saves it.
    }
    const hostTab = await ensureHost();
    const urls = [item.url, ...(item.variants || []).map(v => v.url), ...(item.audios || []).map(a => a.url), ...(item.subs || []).map(s => s.url)].filter(Boolean);
    const rule = await addRefererRule(pageUrl, urls, [hostTab]);
    const select = {};
    let audioOnly = false, subtitlesOnly = false;
    if (item.kind === 'hls' || item.kind === 'dash') {
      const audioTrack = item.audios?.find(a => a.id === choice.audio)
        || (item.kind === 'hls' ? (item.audios.filter(a => a.group === variant?.audio).find(a => a.default) || item.audios.find(a => a.group === variant?.audio)) : null)
        || (mode === 'audio' ? item.audios?.find(a => a.default) || item.audios?.[0] : null);
      const subTrack = item.subs?.find(s => s.id === choice.subs) || (settings.withSubtitles ? (item.subs?.find(s => variant?.subs && s.group === variant.subs) || item.subs?.[0]) : null);
      if (item.kind === 'hls') {
        if (mode === 'video') { select.video = variant?.url || item.url; select.audio = audioTrack?.url || null; }
        if (mode === 'audio') { select.audio = audioTrack?.url || null; if (!select.audio) select.video = (item.variants.filter(v => v.bandwidth).sort((a, b) => a.bandwidth - b.bandwidth)[0] || variant)?.url || item.url; audioOnly = true; }
        if (mode === 'subs' || (mode === 'video' && subTrack)) select.subs = subTrack?.url || null;
      } else {
        if (mode === 'video') { select.video = variant?.id; select.audio = audioTrack?.id || null; }
        if (mode === 'audio') { select.audio = audioTrack?.id || null; audioOnly = true; }
        if (mode === 'subs' || (mode === 'video' && subTrack)) select.subs = subTrack?.id || null;
      }
      subtitlesOnly = mode === 'subs';
      job.subtitleLang = subTrack?.lang || '';
    }
    const spec = {
      id, kind: item.kind === 'hls' || item.kind === 'dash' ? item.kind : 'direct', url: item.url, ext: item.ext, select, audioOnly, subtitlesOnly,
      withSubtitles: !!select.subs, subtitleLang: job.subtitleLang, live: !!item.live,
      convert: settings.convert !== false, concurrency: settings.concurrency, subtitleFormat: settings.subtitleFormat,
      filename: base, directory: settings.directory, saveAs: !!settings.saveAs, incognito,
    };
    updateJob(id, { state: 'running', ruleId: rule }, true);
    await chrome.runtime.sendMessage({ target: 'host', type: 'start', job: spec });
    return { jobId: id };
  } catch (e) {
    updateJob(id, { state: 'error', error: String(e.message || e), endedAt: Date.now() }, true);
    throw e;
  }
}

async function stopJob(id, reason) {
  const j = jobs.get(id);
  if (!j) return false;
  if (j.downloadId != null && CAN_DOWNLOAD && j.kind !== 'hls' && j.kind !== 'dash') {
    await chrome.downloads.cancel(j.downloadId).catch(() => {});
    return true;
  }
  updateJob(id, { stopping: reason }, true);
  return chrome.runtime.sendMessage({ target: 'host', type: 'stop', id, reason }).catch(() => false);
}

// Direct downloads: follow them through the browser's downloads.
if (CAN_DOWNLOAD) chrome.downloads.onChanged.addListener(async d => {
  // Blob downloads made for the host: revoke the blob URL once finished.
  if (blobDownloads.has(d.id) && (d.state?.current === 'complete' || d.state?.current === 'interrupted')) {
    const b = blobDownloads.get(d.id); blobDownloads.delete(d.id);
    chrome.runtime.sendMessage({ target: 'host', type: 'revoke', url: b.url }).catch(() => {});
    b.resolve(d.state.current === 'complete' ? d.id : null);
  }
  const j = [...jobs.values()].find(x => x.downloadId === d.id && x.kind !== 'hls' && x.kind !== 'dash');
  if (!j) return;
  if (d.state?.current === 'complete') {
    const [it] = await chrome.downloads.search({ id: d.id });
    removeRule(j.ruleId);
    finishJob(j.id, [{ name: diskName(it?.filename, j.files?.[0]?.name), size: it?.fileSize, downloadId: d.id }]);
  } else if (d.state?.current === 'interrupted') {
    removeRule(j.ruleId);
    const cancelled = d.error?.current === 'USER_CANCELED';
    updateJob(j.id, { state: cancelled ? 'cancelled' : 'error', error: cancelled ? '' : `Download failed (${d.error?.current || 'interrupted'}).`, endedAt: Date.now() }, true);
  }
});
const blobDownloads = new Map(); // downloadId → { url, resolve }
// The name the file got on disk ("name (1).mp4" when it already existed), or the one we asked for.
function diskName(full, wanted) {
  const n = String(full || '').split(/[\\/]/).pop();
  return /\.[a-z0-9]{2,5}$/i.test(n) ? n : wanted;
}

async function finishJob(id, files) {
  const j = jobs.get(id); if (!j) return;
  updateJob(id, { state: 'done', files, endedAt: Date.now() }, true);
  await settingsReady;
  if (!settings.history || j.incognito) return; // private windows never reach the history
  const { history = [] } = await chrome.storage.local.get('history');
  for (const f of files) {
    history.unshift({ id: newId(), title: j.title, filename: f.name, size: f.size || 0, date: Date.now(), pageUrl: j.pageUrl, url: j.url, downloadId: f.downloadId ?? null, kind: j.kind, mode: j.mode, quality: j.quality, thumb: j.thumb });
  }
  await chrome.storage.local.set({ history: history.slice(0, 1000) });
}

// ---------------------------------------------------------------- context menus
const LINK_PATTERNS = ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'mp3', 'm4a', 'ogg', 'oga', 'opus', 'flac', 'wav', 'm3u8', 'mpd'].flatMap(e => [`*://*/*.${e}`, `*://*/*.${e}?*`]);
function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'media', title: 'Download this video with SaveVideo', contexts: ['video', 'audio'] });
    chrome.contextMenus.create({ id: 'link', title: 'Download linked media with SaveVideo', contexts: ['link'], targetUrlPatterns: LINK_PATTERNS });
    chrome.contextMenus.create({ id: 'downloads', title: 'Downloads', contexts: ['action'] });
  });
}
createMenus(); // on every start: the incognito instance never gets onInstalled
chrome.runtime.onInstalled.addListener(createMenus);

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'downloads') return chrome.tabs.create({ url: 'pages/downloads.html' });
  if (!tab || tab.id < 0) return;
  await ready;
  const t = tabState(tab.id);
  t.meta.url ||= tab.url; t.meta.tabTitle ||= tab.title; t.incognito = tab.incognito;
  try {
    const url = info.menuItemId === 'link' ? info.linkUrl : info.srcUrl;
    if (url && /^https?:/.test(url)) {
      if (isBlockedHost(hostOf(url)) || isBlockedHost(hostOf(tab.url))) return;
      const kind = classify(url, '');
      if (kind === 'hls') { await addPlaylist(tab.id, url); }
      else if (kind === 'dash') { await addManifest(tab.id, url); }
      else addItem(tab.id, { kind: info.mediaType === 'audio' || kind === 'audio' ? 'audio' : 'video', url: stripRange(url), ext: extFrom(url, '', info.mediaType === 'audio' ? 'audio' : 'video') });
      const item = tabState(tab.id).items.find(i => i.url === stripRange(url) || i.url === url);
      if (item) return startDownload({ tabId: tab.id, itemId: item.id });
    }
    // The player builds its stream in script (blob: URL): download the best stream found on the page.
    const best = pickBest(t.items);
    if (best) return startDownload({ tabId: tab.id, itemId: best.id });
    await chrome.action.openPopup?.().catch(() => {});
  } catch (e) { console.warn(e); }
});
function pickBest(items) {
  const usable = items.filter(i => !i.hidden && !i.drm && i.kind !== 'subtitle');
  return usable.filter(i => i.kind === 'hls' || i.kind === 'dash').sort((a, b) => (b.variants?.[0]?.height || 0) - (a.variants?.[0]?.height || 0))[0]
    || usable.filter(i => i.kind === 'video').sort((a, b) => (b.size || 0) - (a.size || 0))[0]
    || usable[0];
}

// ---------------------------------------------------------------- messages
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target === 'host') return; // for the host document
  const reply = p => { Promise.resolve(p).then(r => sendResponse(r ?? null), e => sendResponse({ error: String(e?.message || e) })); return true; };
  switch (msg.type) {
    case 'tab-state': return reply((async () => { await ready; const t = tabs.get(msg.tabId); return t ? { items: t.items, meta: t.meta } : { items: [], meta: {} }; })());
    case 'dom-scan': return reply(addDomItems(msg.tabId, msg.scan));
    case 'download': return reply(startDownload(msg));
    case 'stop': return reply(stopJob(msg.id, msg.reason));
    case 'hide': return reply((async () => { await ready; const t = tabs.get(msg.tabId); const i = t?.items.find(x => x.id === msg.itemId); if (i) { i.hidden = true; persist(msg.tabId); } })());
    case 'rename': return reply((async () => { await ready; const t = tabs.get(msg.tabId); const i = t?.items.find(x => x.id === msg.itemId); if (i) { i.title = msg.title; persist(msg.tabId); } })());
    case 'save-later': return reply(saveForLater(msg.tabId, msg.itemId));
    case 'clear-jobs': for (const [k, j] of jobs) if (j.state !== 'running' && j.state !== 'starting') jobs.delete(k); publishJobs(true); return reply(true);
    case 'show-file': return reply(chrome.downloads?.show(msg.downloadId));
    case 'show-folder': return reply(chrome.downloads?.showDefaultFolder());
    // From the host
    case 'host-progress': updateJob(msg.id, { progress: msg.progress }); return;
    case 'host-done': {
      const j = jobs.get(msg.id); removeRule(j?.ruleId);
      return reply(finishJob(msg.id, msg.files));
    }
    case 'host-error': {
      const j = jobs.get(msg.id); removeRule(j?.ruleId);
      updateJob(msg.id, { state: msg.cancelled ? 'cancelled' : 'error', error: msg.cancelled ? '' : msg.error, endedAt: Date.now() }, true);
      return reply(true);
    }
    case 'host-save': // Chrome: the offscreen document made a blob URL; save it with chrome.downloads
      return reply(new Promise(async (resolve, reject) => {
        try {
          const id = await chrome.downloads.download({ url: msg.url, filename: downloadPath(msg.directory, msg.filename), saveAs: !!msg.saveAs, conflictAction: 'uniquify' });
          blobDownloads.set(id, { url: msg.url, resolve });
        } catch (e) { reject(e); }
      }).then(async id => { if (id == null) return { cancelled: true }; const [it] = await chrome.downloads.search({ id }); return { downloadId: id, name: diskName(it?.filename, msg.filename) }; }));
  }
});

async function saveForLater(tabId, itemId) {
  await ready;
  const t = tabs.get(tabId);
  const item = t?.items.find(i => i.id === itemId);
  if (!item) return false;
  if (t.incognito) return { error: 'Not saved: SaveVideo keeps nothing from private windows.' };
  const { saved = [] } = await chrome.storage.local.get('saved');
  if (saved.some(s => s.item.url === item.url)) return true;
  saved.unshift({ id: newId(), title: itemTitle(t?.meta, item, t?.items), pageUrl: t.meta.url, thumb: t.meta.thumb || '', date: Date.now(), item });
  await chrome.storage.local.set({ saved: saved.slice(0, 500) });
  return true;
}
// Download from the saved list (the tab may be gone): uses the stored item.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== 'download-saved') return;
  (async () => {
    const { saved = [] } = await chrome.storage.local.get('saved');
    const s = saved.find(x => x.id === msg.id);
    if (!s) throw new Error('Not found');
    const tabId = sender.tab?.id ?? -1;
    const st = tabState(tabId);
    if (!st.items.some(i => i.id === s.item.id)) st.items.push({ ...s.item, hidden: true });
    st.meta.url ||= s.pageUrl;
    return startDownload({ tabId, itemId: s.item.id, name: s.title, pageUrl: s.pageUrl, thumb: s.thumb, choice: msg.choice });
  })().then(sendResponse, e => sendResponse({ error: String(e.message || e) }));
  return true;
});

// Test hooks (used by test/run.mjs through the service worker).
globalThis.svState = async tabId => { await ready; return tabs.get(tabId); };
globalThis.svDownload = req => startDownload(req);
globalThis.svJobs = () => [...jobs.values()];
globalThis.svStop = (id, reason) => stopJob(id, reason);
