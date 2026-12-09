// End-to-end tests: loads the extension exactly as shipped (extension/ is the Chrome build, real
// manifest and permissions) into Playwright's Chromium, opens pages that play media, checks what
// SaveVideo detects, downloads through the real pipeline (offscreen engine + chrome.downloads),
// and checks the saved files with ffprobe/ffmpeg.
//
//   node test/run.mjs                 # local fixtures (needs test/out/media-src: node test/media.mjs)
//   node test/run.mjs --web           # also real public websites
//   node test/run.mjs --only=name     # filter by case name
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const ext = path.join(root, '..', 'extension');
const out = path.join(root, 'out');
const dlDir = path.join(out, 'downloads');
const gen = path.join(out, 'media-src');
const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice(7);
const web = args.includes('--web');
const webOnly = args.includes('--web-only');
const headed = args.includes('--headed');
if (!fs.existsSync(path.join(gen, '.done'))) execFileSync('node', [path.join(root, 'media.mjs'), '--only=parsers'], { stdio: 'inherit' });
fs.rmSync(dlDir, { recursive: true, force: true });
fs.mkdirSync(dlDir, { recursive: true });

// ---------------------------------------------------------------- fixture server
const PAGES = {
  'hls.html': `<title>Test pattern (HLS)</title><meta property="og:image" content="/poster.png"><h1>HLS</h1><video id=v></video>
    <script>fetch('/media/ts/master.m3u8').then(r => r.text()).then(() => fetch('/media/ts/hi.m3u8'))</script>`,
  'fmp4.html': `<title>Separate audio and subtitles</title><h1>fMP4</h1>
    <script>fetch('/media/fmp4/master.m3u8').then(() => Promise.all([fetch('/media/fmp4/0.m3u8'), fetch('/media/fmp4/English.m3u8'), fetch('/media/fmp4/subs.m3u8')]))</script>`,
  'dash.html': `<title>DASH page</title><script>fetch('/media/dash/manifest.mpd')</script>`,
  'mp4.html': `<title>A plain MP4</title><video src="/media/src.mp4" preload="auto" controls width=640></video>
    <video src="/media/tiny.mp4" preload="auto" muted></video>`,
  'live.html': `<title>Live channel</title><script>fetch('/live/index.m3u8')</script>`,
  'drm.html': `<title>Protected</title><script>fetch('/drm/master.m3u8')</script>`,
  'blob.html': `<title>MSE player</title><video id=v></video><script>fetch('/media/packed/master.m3u8'); const ms = new MediaSource(); v.src = URL.createObjectURL(ms);</script>`,
  'link.html': `<title>Links</title><p><a id=a href="/media/src.mp4">Download the clip</a></p>`,
};
const liveStart = Date.now();
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const name = u.pathname.slice(1);
  if (PAGES[name]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(`<!doctype html><meta charset=utf-8>${PAGES[name]}`); }
  if (name === 'poster.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(fs.readFileSync(path.join(root, '..', 'extension', 'icons', 'icon128.png'))); }
  if (name === 'drm/master.m3u8') {
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
    return res.end('#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://key",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360\n/media/ts/lo.m3u8\n');
  }
  if (name === 'live/index.m3u8') {
    const ts = fs.readFileSync(path.join(gen, 'long/index.m3u8'), 'utf8').split('\n');
    const segs = []; for (let i = 0; i < ts.length; i++) if (ts[i].startsWith('#EXTINF')) segs.push([ts[i], ts[i + 1]]);
    const head = Math.min(segs.length, 3 + Math.floor((Date.now() - liveStart) / 2000));
    const from = Math.max(0, head - 3);
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'cache-control': 'no-store' });
    return res.end(['#EXTM3U', '#EXT-X-TARGETDURATION:6', `#EXT-X-MEDIA-SEQUENCE:${from}`, ...segs.slice(from, head).flatMap(([a, b]) => [a, `/media/long/${b}`])].join('\n'));
  }
  if (name.startsWith('media/')) {
    const f = path.join(gen, name.slice(6));
    if (!f.startsWith(gen) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    const type = { '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml', '.ts': 'video/mp2t', '.m4s': 'video/iso.segment', '.mp4': 'video/mp4', '.aac': 'audio/aac', '.vtt': 'text/vtt' }[path.extname(f)] || 'application/octet-stream';
    const size = fs.statSync(f).size;
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (m) {
      const a = Number(m[1]), b = m[2] ? Number(m[2]) : size - 1;
      res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1, 'accept-ranges': 'bytes' });
      return fs.createReadStream(f, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' });
    return fs.createReadStream(f).pipe(res);
  }
  res.writeHead(404); res.end();
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
// A small (< 512 KB) clip that should be ignored by default.
if (!fs.existsSync(path.join(gen, 'tiny.mp4'))) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-t', '2', '-pix_fmt', 'yuv420p', path.join(gen, 'tiny.mp4')]);

// ---------------------------------------------------------------- browser
const profile = path.join(root, '.profile');
fs.rmSync(profile, { recursive: true, force: true }); // fresh profile: Chrome caches service-worker code
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: !headed, viewport: { width: 1280, height: 800 }, acceptDownloads: true, downloadsPath: dlDir,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required'],
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
// Wait until the background module has finished loading (its listeners are registered at the end
// of evaluation); a page loaded during the first moments after install isn't seen otherwise.
await sw.evaluate(() => new Promise(r => { const t = setInterval(() => { if (globalThis.svState) { clearInterval(t); r(); } }, 50); }));
await new Promise(r => setTimeout(r, 1500));
const E = p => `chrome-extension://${extId}/pages/${p}`;
const errors = [];
ctx.on('weberror', e => { if (String(e.page()?.url()).startsWith('chrome-extension')) errors.push(String(e.error())); });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const tabIdOf = url => sw.evaluate(async u => (await chrome.tabs.query({})).find(t => t.url === u)?.id, url);
const stateOf = id => sw.evaluate(id => globalThis.svState(id).then(s => s && { items: s.items, meta: s.meta }), id);
async function waitItems(tabId, n = 1, ms = 10000) {
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < ms) { s = await stateOf(tabId); if ((s?.items.filter(i => !i.hidden).length || 0) >= n) { await sleep(800); return (await stateOf(tabId)) || s; } await sleep(250); }
  return s || { items: [], meta: {} };
}
async function waitJob(jobId, ms = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const j = await sw.evaluate(id => globalThis.svJobs().find(x => x.id === id), jobId);
    if (j && ['done', 'error', 'cancelled'].includes(j.state)) return j;
    await sleep(300);
  }
  return sw.evaluate(id => globalThis.svJobs().find(x => x.id === id), jobId);
}
async function savedFile(job) {
  const id = job.files?.[0]?.downloadId ?? job.downloadId;
  if (id == null) return null;
  const [d] = await sw.evaluate(id => chrome.downloads.search({ id }), id);
  return d?.filename;
}
function probe(file) {
  try { return probeRaw(file); } catch (e) { return { error: String(e.stderr || e.message).slice(0, 300), decodeErrors: 1 }; }
}
function probeRaw(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString());
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio');
  let errs = 0;
  try { execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { errs = String(e.stderr).split('\n').filter(Boolean).length; }
  return { duration: Number(j.format.duration), format: j.format.format_name, video: v && `${v.codec_name} ${v.width}x${v.height}`, audio: a && `${a.codec_name}`, decodeErrors: errs };
}

const results = [];
function record(name, ok, info, problems = []) {
  results.push({ name, ok, problems, ...info });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${problems.join('; ')}`);
}

// Download one item through the background (as the popup does) and check the file.
async function download(tabId, item, choice, expect = {}) {
  const r = await sw.evaluate(a => globalThis.svDownload(a).catch(e => ({ error: String(e.message || e) })), { tabId, itemId: item.id, choice });
  if (r.error) return { problems: [`download: ${r.error}`] };
  if (expect.stopAfter) { await sleep(expect.stopAfter); const sr = await sw.evaluate(id => globalThis.svStop(id, 'keep'), r.jobId).catch(e => `error ${e.message}`); if (process.env.SV_DEBUG) console.log('stop →', sr); }
  const job = await waitJob(r.jobId, expect.timeout || 120000);
  const problems = [];
  if (job?.state !== 'done') return { job, problems: [`job ${job?.state}: ${job?.error || ''} ${JSON.stringify(job?.progress || {})} stopping=${job?.stopping || ''}`] };
  const files = [];
  for (const f of job.files) {
    if (f.downloadId == null && job.downloadId == null) continue;
    const [d] = await sw.evaluate(id => chrome.downloads.search({ id }), f.downloadId ?? job.downloadId);
    if (!d || d.state !== 'complete') { problems.push(`download not complete: ${d?.state} ${d?.error || ''}`); continue; }
    files.push({ name: f.name, path: d.filename, mime: d.mime, bytes: d.fileSize });
  }
  const media = files.filter(f => !/\.(srt|vtt)$/.test(f.name));
  for (const f of media) {
    f.probe = probe(f.path);
    if (f.probe.decodeErrors) problems.push(`${f.name}: ${f.probe.decodeErrors} decode errors`);
    if (expect.video && !f.probe.video?.startsWith(expect.video)) problems.push(`video ${f.probe.video} != ${expect.video}`);
    if (expect.audio && !f.probe.audio?.startsWith(expect.audio)) problems.push(`audio ${f.probe.audio} != ${expect.audio}`);
    if (expect.noVideo && f.probe.video) problems.push(`unexpected video`);
    if (expect.duration && Math.abs(f.probe.duration - expect.duration) > 1) problems.push(`duration ${f.probe.duration} != ${expect.duration}`);
    if (expect.minDuration && !(f.probe.duration >= expect.minDuration)) problems.push(`duration ${f.probe.duration} < ${expect.minDuration}`);
  }
  if (expect.ext && !files.some(f => f.name.endsWith(expect.ext))) problems.push(`no ${expect.ext} file in ${files.map(f => f.name)}`);
  if (expect.files && files.length !== expect.files) problems.push(`${files.length} files != ${expect.files}`);
  return { job, files, problems };
}

async function openPage(url) {
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(e => console.log('  goto:', String(e).split('\n')[0]));
  return page;
}

// ---------------------------------------------------------------- fixture cases
const want = n => (!only || n.includes(only)) && !webOnly;
if (want('hls-master')) {
  const page = await openPage(`${base}/hls.html`);
  const tabId = await tabIdOf(page.url());
  const s = await waitItems(tabId);
  const items = s.items.filter(i => !i.hidden);
  const p = [];
  if (items.length !== 1 || items[0].kind !== 'hls') p.push(`items ${JSON.stringify(items.map(i => [i.kind, i.url]))}`);
  if (items[0]?.variants?.length !== 2) p.push(`variants ${items[0]?.variants?.length}`);
  if (Math.abs((items[0]?.duration || 0) - 20) > 1) p.push(`duration ${items[0]?.duration}`);
  const badge = await sw.evaluate(id => chrome.action.getBadgeText({ tabId: id }), tabId);
  if (badge !== '1') p.push(`badge "${badge}"`);
  const r = items[0] ? await download(tabId, items[0], { mode: 'video', variant: items[0].variants[1].id }, { video: 'h264 640x360', audio: 'aac', duration: 20, ext: '.mp4' }) : { problems: [] };
  const a = items[0] ? await download(tabId, items[0], { mode: 'audio' }, { noVideo: true, audio: 'aac', duration: 20, ext: '.m4a' }) : { problems: [] };
  record('hls-master', !p.length && !r.problems.length && !a.problems.length, { files: [...(r.files || []), ...(a.files || [])].map(f => f.name), badge }, [...p, ...r.problems, ...a.problems]);
  await page.close();
}
if (want('fmp4-subs')) {
  const page = await openPage(`${base}/fmp4.html`);
  const tabId = await tabIdOf(page.url());
  const s = await waitItems(tabId);
  const it = s.items.find(i => i.kind === 'hls');
  const p = [];
  if (s.items.filter(i => !i.hidden).length !== 1) p.push(`items ${s.items.map(i => i.url)}`);
  if (!it?.subs?.length || !it?.audios?.length) p.push(`renditions a=${it?.audios?.length} s=${it?.subs?.length}`);
  await sw.evaluate(() => chrome.storage.sync.set({ withSubtitles: true }));
  const r = it ? await download(tabId, it, { mode: 'video', variant: it.variants[0].id }, { video: 'h264', audio: 'aac', duration: 20, files: 2 }) : { problems: [] };
  await sw.evaluate(() => chrome.storage.sync.remove('withSubtitles'));
  const srt = r.files?.find(f => f.name.endsWith('.srt'));
  if (srt) { const txt = fs.readFileSync(srt.path, 'utf8'); if ((txt.match(/-->/g) || []).length !== 10) p.push(`srt cues ${(txt.match(/-->/g) || []).length}`); }
  else p.push('no .srt saved');
  record('fmp4-subs', !p.length && !r.problems.length, { files: r.files?.map(f => f.name) }, [...p, ...r.problems]);
  await page.close();
}
if (want('dash')) {
  const page = await openPage(`${base}/dash.html`);
  const tabId = await tabIdOf(page.url());
  const s = await waitItems(tabId);
  const it = s.items.find(i => i.kind === 'dash');
  const r = it ? await download(tabId, it, {}, { video: 'h264 640x360', audio: 'aac', duration: 20 }) : { problems: ['not detected'] };
  record('dash', !r.problems.length, { files: r.files?.map(f => f.name) }, r.problems);
  await page.close();
}
if (want('mp4-direct')) {
  const page = await openPage(`${base}/mp4.html`);
  const tabId = await tabIdOf(page.url());
  await page.waitForTimeout(1500);
  const s = await waitItems(tabId);
  const vis = s.items.filter(i => !i.hidden);
  const p = [];
  if (vis.length !== 1 || !vis[0].url.endsWith('/src.mp4')) p.push(`items ${JSON.stringify(vis.map(i => [i.kind, i.url, i.size]))} (tiny.mp4 must be ignored)`);
  const r = vis[0] ? await download(tabId, vis[0], {}, { video: 'h264 640x360', duration: 20, ext: '.mp4' }) : { problems: [] };
  record('mp4-direct', !p.length && !r.problems.length, { files: r.files?.map(f => f.name) }, [...p, ...r.problems]);
  await page.close();
}
if (want('live')) {
  const page = await openPage(`${base}/live.html`);
  const tabId = await tabIdOf(page.url());
  const s = await waitItems(tabId);
  const it = s.items.find(i => i.kind === 'hls');
  const p = [];
  if (!it?.live) p.push('not marked live');
  const r = it ? await download(tabId, it, {}, { stopAfter: 7000, video: 'h264', audio: 'aac', minDuration: 12 }) : { problems: [] };
  record('live-record', !p.length && !r.problems.length, { files: r.files?.map(f => [f.name, f.probe?.duration]) }, [...p, ...r.problems]);
  await page.close();
}
if (want('navigation')) {
  // history.pushState (players do it when a track starts) keeps the list; loading a new page clears it.
  const page = await openPage(`${base}/hls.html`);
  const tabId = await tabIdOf(page.url());
  const p = [];
  if (!(await waitItems(tabId)).items.some(i => i.kind === 'hls')) p.push('nothing found on hls.html');
  await page.evaluate(() => history.pushState({}, '', '/hls.html?track=2'));
  await sleep(800);
  if (!(await stateOf(tabId))?.items.some(i => i.kind === 'hls')) p.push('pushState cleared the list');
  await page.goto(`${base}/mp4.html`, { waitUntil: 'domcontentloaded' });
  const s = await waitItems(tabId);
  const kinds = s.items.map(i => i.kind);
  if (kinds.includes('hls') || !kinds.includes('video')) p.push(`after loading mp4.html: ${kinds}`);
  record('navigation', !p.length, { kinds }, p);
  await page.close();
}
if (want('drm')) {
  const page = await openPage(`${base}/drm.html`);
  const tabId = await tabIdOf(page.url());
  const s = await waitItems(tabId);
  const it = s.items.find(i => i.kind === 'hls');
  const r = it && await sw.evaluate(a => globalThis.svDownload(a).then(() => 'started', e => String(e.message)), { tabId, itemId: it.id });
  record('drm-refused', !!it?.drm && /DRM/.test(r || ''), { r });
  await page.close();
}
if (want('blob-context-menu')) {
  // A player with a blob: video: the context-menu path downloads the best stream on the page.
  const page = await openPage(`${base}/blob.html`);
  const tabId = await tabIdOf(page.url());
  const s = await waitItems(tabId);
  const it = s.items.find(i => i.kind === 'hls');
  const r = it ? await download(tabId, it, {}, { video: 'h264', audio: 'aac', duration: 20 }) : { problems: ['not detected'] };
  record('packed-audio-page', !r.problems.length, { files: r.files?.map(f => f.name) }, r.problems);
  await page.close();
}

// ---------------------------------------------------------------- popup as a page (shipped UI)
if (want('popup')) {
  const page = await openPage(`${base}/hls.html`);
  const tabId = await tabIdOf(page.url());
  await waitItems(tabId);
  const pop = await ctx.newPage();
  pop.on('pageerror', e => errors.push(`popup: ${e.message}`));
  await pop.setViewportSize({ width: 400, height: 520 });
  await pop.goto(`${E('popup.html')}?tab=${tabId}`);
  await pop.waitForSelector('.media', { timeout: 8000 }).catch(() => {});
  const rows = await pop.locator('.media').count();
  const options = await pop.locator('.media select option').allTextContents();
  await pop.screenshot({ path: path.join(out, 'popup-hls.png') });
  // Choose 360p, click Download, and watch progress turn into "Saved".
  await pop.selectOption('.media select', { label: options.find(o => o.startsWith('360p')) });
  await pop.click('.media [data-act="download"]');
  await pop.waitForSelector('.job.done', { timeout: 60000 }).catch(() => {});
  await pop.screenshot({ path: path.join(out, 'popup-done.png') });
  const doneText = await pop.locator('.job .meta').first().textContent().catch(() => '');
  // Item menu: rename then hide.
  await pop.click('.media [data-act="more"]');
  await pop.click('#itemMenu [data-act="rename"]');
  await pop.fill('.title-input', 'My renamed clip');
  await pop.keyboard.press('Enter');
  await pop.waitForTimeout(300);
  const renamed = await sw.evaluate(id => globalThis.svState(id).then(s => s.items[0].title), tabId);
  const p = [];
  if (rows !== 1) p.push(`rows ${rows}`);
  if (!options.some(o => o.startsWith('720p')) || !options.includes('Audio only')) p.push(`options ${options}`);
  if (!/Saved/.test(doneText)) p.push(`job text "${doneText}"`);
  if (renamed !== 'My renamed clip') p.push(`rename ${renamed}`);
  record('popup', !p.length, { options, doneText }, p);
  await pop.close(); await page.close();
}

// ---------------------------------------------------------------- real websites
// Each case: open the page, start playback the way a user would, wait for detection, then
// download the default choice (live / very long ones are stopped after a while with "Stop & save").
const WEB = [
  { name: 'hlsjs-demo-apple-fmp4', url: 'https://hlsjs.video-dev.org/demo/?src=https%3A%2F%2Fdevstreaming-cdn.apple.com%2Fvideos%2Fstreaming%2Fexamples%2Fimg_bipbop_adv_example_fmp4%2Fmaster.m3u8', kind: 'hls', stopAfter: 25000, choice: 'lowest' },
  { name: 'hlsjs-demo-mux-ts', url: 'https://hlsjs.video-dev.org/demo/?src=https%3A%2F%2Ftest-streams.mux.dev%2Fx36xhzz%2Fx36xhzz.m3u8', kind: 'hls', stopAfter: 25000, choice: 'lowest' },
  { name: 'dashif-reference', url: 'https://reference.dashif.org/dash.js/latest/samples/dash-if-reference-player/index.html?url=https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd&autoLoad=true', kind: 'dash', stopAfter: 25000, choice: 'lowest' },
  { name: 'wikimedia-commons-webm', url: 'https://commons.wikimedia.org/wiki/File:Wikipedia_Edit_2014.webm', kind: 'video', play: true },
  { name: 'internet-archive-mp4', url: 'https://archive.org/details/Popeye_forPresident', kind: 'video', play: true, stopAfter: 20000 },
  // Vimeo now encrypts its HLS (FairPlay/Widevine): expect a "Protected" row and no broken file rows.
  { name: 'vimeo-drm', url: 'https://vimeo.com/76979871', kind: 'any', play: true, expectDrm: true },
  { name: 'peertube-tilvids', url: 'https://tilvids.com/w/f747058d-3991-4046-a1c9-29c184daa0ff', kind: 'hls', play: true, stopAfter: 25000, choice: 'lowest', onlyKind: true },
  { name: 'ted-talk', url: 'https://www.ted.com/talks/sir_ken_robinson_do_schools_kill_creativity', kind: 'any', play: true, stopAfter: 25000, choice: 'lowest' },
  { name: 'dailymotion', url: 'https://www.dailymotion.com/video/x8j6lqm', kind: 'any', play: true, stopAfter: 25000, choice: 'lowest' },
  { name: 'unified-live', url: 'https://hlsjs.video-dev.org/demo/?src=https%3A%2F%2Fdemo.unified-streaming.com%2Fk8s%2Flive%2Fstable%2Flive.isml%2F.m3u8', kind: 'hls', stopAfter: 20000, live: true, choice: 'lowest' },
  { name: 'archive-radio-mp3', url: 'https://archive.org/details/OTRR_Dragnet_Singles', kind: 'audio', play: true, stopAfter: 15000 },
];
async function tryPlay(page) {
  for (const sel of ['video', 'button[aria-label*="Play" i]', '.vp-controls button', '[data-testid*="play" i]', '.jw-icon-display', '.plyr__control--overlaid']) {
    const el = page.locator(sel).first();
    if (await el.count().catch(() => 0)) { await el.click({ timeout: 3000, force: true }).catch(() => {}); break; }
  }
  await page.evaluate(() => { for (const v of document.querySelectorAll('video, audio')) { v.muted = true; v.play?.().catch(() => {}); } }).catch(() => {});
}
if ((web || webOnly)) for (const c of WEB) {
  if (only && !c.name.includes(only)) continue;
  const t0 = Date.now();
  const page = await openPage(c.url);
  await page.waitForTimeout(4000);
  if (c.play) await tryPlay(page);
  const tabId = await tabIdOf(page.url()) ?? await sw.evaluate(async () => (await chrome.tabs.query({ active: true }))[0]?.id);
  // The popup's page scan runs when it opens; run it too.
  const pop = await ctx.newPage();
  await pop.goto(`${E('popup.html')}?tab=${tabId}`).catch(() => {});
  await page.bringToFront();
  const s = await waitItems(tabId, 1, 15000);
  await pop.screenshot({ path: path.join(out, `web-${c.name}-popup.png`) }).catch(() => {});
  await pop.close();
  const items = s.items.filter(i => !i.hidden && !i.drm && i.kind !== 'subtitle');
  const pick = items.find(i => c.kind === 'any' || i.kind === c.kind) || null;
  const detected = items.map(i => `${i.kind}${i.live ? '(live)' : ''}:${i.variants?.length || ''}v${i.audios?.length || 0}a${i.subs?.length || 0}s ${i.url.slice(0, 80)}`);
  let r = { problems: [] };
  if (c.expectDrm) {
    if (!s.items.some(i => i.drm)) r.problems.push('no protected item shown');
    if (items.length) r.problems.push(`unexpected downloadable rows: ${detected.join(' | ')}`);
  } else if (c.onlyKind && items.some(i => i.kind !== c.kind)) r.problems.push(`extra rows: ${detected.join(' | ')}`);
  if (c.expectDrm) {}
  else if (!pick) r.problems.push(`nothing of kind ${c.kind} detected (${detected.join(' | ') || 'no items'})`);
  else {
    let choice = {};
    if (c.choice === 'lowest' && pick.variants?.length) {
      const vids = pick.variants.filter(v => v.label !== 'Audio');
      choice = { mode: 'video', variant: vids[vids.length - 1].id };
    }
    const pre = r.problems; r = await download(tabId, pick, choice, { stopAfter: c.stopAfter, minDuration: 2, timeout: 240000 }); r.problems.unshift(...pre);
  }
  record(`web:${c.name}`, !r.problems.length, { url: c.url, detected, ms: Date.now() - t0, files: r.files?.map(f => ({ name: f.name, bytes: f.bytes, ...f.probe })) }, r.problems);
  await page.close();
}

fs.writeFileSync(path.join(out, web || webOnly ? 'results-web.json' : 'results.json'), JSON.stringify({ results, errors }, null, 2));
console.log(`${results.filter(r => r.ok).length}/${results.length} passed`, errors.length ? `\nextension page errors: ${errors.join('\n')}` : '');
await ctx.close(); server.close();
process.exit(results.every(r => r.ok) ? 0 : 1);
