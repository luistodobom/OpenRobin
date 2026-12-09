// Firefox end-to-end test: installs dist/firefox (as built by scripts/build.mjs) into a real
// headless Firefox over WebDriver BiDi, plays fixture pages, downloads through the real pipeline
// (engine in the extension's downloads tab, chrome.downloads), checks files with ffprobe, takes
// UI screenshots, and checks that nothing from a private window reaches the history.
//
//   node test/firefox.mjs [--headed] [--firefox=/path/to/firefox]
import { spawn, execFileSync } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, GECKO_ID } from '../scripts/build.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const headed = args.includes('--headed');
const firefoxBin = args.find(a => a.startsWith('--firefox='))?.slice(10) || '/Applications/Firefox.app/Contents/MacOS/firefox';
const out = path.join(root, 'out');
const gen = path.join(out, 'media-src');
const UUID = '5b0f7d2e-8c41-4d7a-9f3e-6a1c2b3d4e5f';
const EXT = `moz-extension://${UUID}`;
if (!fs.existsSync(path.join(gen, '.done'))) execFileSync('node', [path.join(root, 'media.mjs'), '--only=parsers'], { stdio: 'inherit' });

// Extension as shipped for Firefox. BiDi can't navigate a tab to moz-extension:// URLs, so the
// test build opens its own page on startup and the test drives that tab.
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
fs.appendFileSync(path.join(ext, 'background.js'), "\nchrome.tabs.create({ url: 'pages/options.html?test', active: false });\n");
fs.mkdirSync(out, { recursive: true });

// Profile: fixed extension UUID, a known download folder, "Run in Private Windows: Allow" and
// the host access Firefox asks the user for (MV3 host permissions are opt-in there).
const profile = path.join(root, '.profile-firefox');
const downloads = path.join(profile, 'downloads');
fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(downloads, { recursive: true });
const prefs = {
  'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }),
  'browser.download.dir': downloads, 'browser.download.folderList': 2, 'browser.download.useDownloadDir': true,
  'browser.download.always_ask_before_handling_new_types': false, 'browser.download.alwaysOpenPanel': false,
  'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false, 'toolkit.telemetry.reportingpolicy.firstRun': false,
  'media.autoplay.default': 0,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
fs.writeFileSync(path.join(profile, 'extension-preferences.json'), JSON.stringify({ [GECKO_ID]: { permissions: ['internal:privateBrowsingAllowed'], origins: ['<all_urls>'] } }));

// Fixture server (same pages as test/run.mjs)
const PAGES = {
  'hls.html': `<title>Test pattern (HLS)</title><script>fetch('/media/ts/master.m3u8').then(r => r.text()).then(() => fetch('/media/ts/hi.m3u8'))</script>`,
  'fmp4.html': `<title>Separate audio</title><script>fetch('/media/fmp4/master.m3u8')</script>`,
  'dash.html': `<title>DASH page</title><script>fetch('/media/dash/manifest.mpd')</script>`,
  'mp4.html': `<title>A plain MP4</title><video src="/media/src.mp4" preload="auto" controls></video>`,
};
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname.slice(1);
  if (PAGES[name]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(`<!doctype html><meta charset=utf-8>${PAGES[name]}`); }
  const f = path.join(gen, name.replace(/^media\//, ''));
  if (!name.startsWith('media/') || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const type = { '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml', '.ts': 'video/mp2t', '.m4s': 'video/iso.segment', '.mp4': 'video/mp4' }[path.extname(f)] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'content-length': fs.statSync(f).size });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

// Firefox + BiDi connection
const port = 9300 + Math.floor(Math.random() * 500);
const ff = spawn(firefoxBin, ['-profile', profile, '-no-remote', `--remote-debugging-port=${port}`, ...(headed ? [] : ['-headless']), 'about:blank'], {
  stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
});
let stderr = '';
ff.stderr.on('data', d => { stderr += d; });
const deadline = Date.now() + 30000;
let ws;
for (;;) {
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    break;
  } catch {
    if (Date.now() > deadline) throw new Error(`Firefox did not start:\n${stderr}`);
    await new Promise(r => setTimeout(r, 300));
  }
}
let seq = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.type === 'error' ? rej(new Error(`${m.error}: ${m.message}`)) : res(m.result); }
};
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
function probe(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString());
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio');
  let errs = 0;
  try { execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { errs = String(e.stderr).split('\n').filter(Boolean).length; }
  return { duration: Math.round(Number(j.format.duration) * 10) / 10, video: v && `${v.codec_name} ${v.width}x${v.height}`, audio: a?.codec_name, errs };
}

try {
  await send('session.new', { capabilities: {} });
  const { extension } = await send('webExtension.install', { extensionData: { type: 'path', path: ext } });
  check(extension === GECKO_ID, `installed ${extension}`);
  const { contexts: [first] } = await send('browsingContext.getTree', { maxDepth: 0 });
  const page = first.context;
  let extTab;
  for (let i = 0; i < 50 && !extTab; i++) {
    const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
    extTab = contexts.find(c => c.url.startsWith(EXT))?.context;
    if (!extTab) await sleep(200);
  }
  if (!extTab) throw new Error('extension page did not open');
  for (let i = 0; i < 50; i++) {
    const r = await send('script.evaluate', { expression: 'typeof chrome + document.readyState', target: { context: extTab }, awaitPromise: false }).catch(() => null);
    if (r?.result?.value === 'objectcomplete') break;
    await sleep(200);
  }
  const nav = async (context, url) => {
    if (!url.startsWith(EXT)) return send('browsingContext.navigate', { context, url, wait: 'complete' });
    await send('script.evaluate', { expression: `location.href = ${JSON.stringify(url)}`, target: { context }, awaitPromise: false });
    for (let i = 0; i < 50; i++) {
      await sleep(200);
      const r = await send('script.evaluate', { expression: 'location.href + "|" + document.readyState', target: { context }, awaitPromise: false }).catch(() => null);
      if (r?.result?.value === `${url}|complete`) return;
    }
    throw new Error(`could not open ${url}`);
  };
  const inExt = async (fn, ...a) => {
    const r = await send('script.callFunction', {
      functionDeclaration: `async (...a) => JSON.stringify(await (${fn})(...a.map(x => JSON.parse(x))))`,
      arguments: a.map(v => ({ type: 'string', value: JSON.stringify(v) })),
      target: { context: extTab }, awaitPromise: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value);
  };
  const access = await inExt(async () => chrome.permissions.contains({ origins: ['<all_urls>'] }));
  check(access, 'host access granted (as after clicking “Allow access”)');

  // Detect + download one case.
  const run = async (name, fixture, pick, choice, expect) => {
    await nav(page, `${base}/${fixture}`);
    await sleep(2500);
    const res = await inExt(async (url, pick, choice) => {
      const bg = await chrome.runtime.getBackgroundPage();
      const tab = (await chrome.tabs.query({})).find(t => t.url === url);
      let st;
      for (let i = 0; i < 40; i++) { st = await bg.svState(tab.id); if (st?.items?.some(i => i.kind === pick)) break; await new Promise(r => setTimeout(r, 250)); }
      const item = st?.items?.find(i => i.kind === pick);
      if (!item) return { error: `not detected: ${JSON.stringify(st?.items?.map(i => i.kind))}` };
      const variant = choice === 'lowest' ? item.variants[item.variants.length - 1].id : undefined;
      const { jobId, error } = await bg.svDownload({ tabId: tab.id, itemId: item.id, choice: variant ? { mode: 'video', variant } : {} }).catch(e => ({ error: String(e.message) }));
      if (error) return { error };
      for (let i = 0; i < 400; i++) {
        const j = bg.svJobs().find(x => x.id === jobId);
        if (['done', 'error', 'cancelled'].includes(j?.state)) return { state: j.state, error: j.error, files: j.files };
        await new Promise(r => setTimeout(r, 250));
      }
      return { error: 'timeout' };
    }, `${base}/${fixture}`, pick, choice);
    if (res.error) return check(false, `${name}: ${res.error}`);
    const f = res.files?.[0]?.name && fs.readdirSync(downloads).find(x => x === res.files[0].name);
    const p = f ? probe(path.join(downloads, f)) : null;
    check(!!p && !p.errs && (!expect.video || p.video?.startsWith(expect.video)) && (!expect.audio || p.audio === expect.audio) && Math.abs(p.duration - expect.duration) < 1,
      `${name}: ${f} ${JSON.stringify(p)}`);
  };
  await run('hls-ts-360p', 'hls.html', 'hls', 'lowest', { video: 'h264 640x360', audio: 'aac', duration: 20 });
  await run('hls-fmp4-separate-audio', 'fmp4.html', 'hls', null, { video: 'h264', audio: 'aac', duration: 20 });
  await run('dash', 'dash.html', 'dash', null, { video: 'h264', audio: 'aac', duration: 20 });
  await run('mp4-direct', 'mp4.html', 'video', null, { video: 'h264', duration: 20 });

  const hostTabs = await inExt(async () => (await chrome.tabs.query({})).filter(t => t.url.includes('downloads.html?host')).length);
  check(hostTabs === 1, `streams ran in one SaveVideo downloads tab (${hostTabs})`);
  const hist = await inExt(async () => (await chrome.storage.local.get('history')).history?.length || 0);
  check(hist === 4, `history has the 4 downloads (${hist})`);

  // UI pages: Firefox wording; screenshots (BiDi can't screenshot privileged pages; the extension can).
  const shot = async (name, url) => {
    await nav(extTab, url);
    await inExt(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true }));
    await sleep(800);
    const png = await inExt(async () => chrome.tabs.captureVisibleTab());
    fs.writeFileSync(path.join(out, `firefox-ui-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    return (await send('script.evaluate', { expression: 'document.body.innerText', target: { context: extTab }, awaitPromise: false })).result.value;
  };
  const opts = await shot('options', `${EXT}/pages/options.html`);
  check(/Private windows/.test(opts) && !/Chrome/.test(opts), 'options: Firefox wording, no “Chrome”');
  const dl = await shot('downloads', `${EXT}/pages/downloads.html`);
  check(/Today/.test(dl) && /\.mp4/.test(dl), 'downloads page lists files');
  const tabUrl = `${base}/hls.html`;
  await nav(page, tabUrl); await sleep(1500);
  const pageTab = await inExt(async u => (await chrome.tabs.query({})).find(t => t.url === u)?.id ?? null, tabUrl);
  const pop = await shot('popup', `${EXT}/pages/popup.html?tab=${pageTab}`);
  check(/Download/.test(pop) && /HLS stream/.test(pop), `popup lists the stream (${pop.replace(/\s+/g, ' ').slice(0, 80)})`);

  // Private window: downloads work, nothing reaches the history.
  const priv = await inExt(async url => {
    if (!(await chrome.extension.isAllowedIncognitoAccess())) return { skipped: 'not allowed in private windows' };
    const bg = await chrome.runtime.getBackgroundPage();
    const before = (await chrome.storage.local.get('history')).history?.length || 0;
    const win = await chrome.windows.create({ incognito: true, url });
    let tab;
    for (let i = 0; i < 50; i++) { [tab] = await chrome.tabs.query({ windowId: win.id }); if (tab?.status === 'complete' && tab.url === url) break; await new Promise(r => setTimeout(r, 200)); }
    let st;
    for (let i = 0; i < 40; i++) { st = await bg.svState(tab.id); if (st?.items?.length) break; await new Promise(r => setTimeout(r, 250)); }
    const item = st?.items?.[0];
    if (!item) return { error: 'not detected in private window' };
    const { jobId } = await bg.svDownload({ tabId: tab.id, itemId: item.id, choice: { mode: 'audio' } });
    let j;
    for (let i = 0; i < 200; i++) { j = bg.svJobs().find(x => x.id === jobId); if (['done', 'error'].includes(j?.state)) break; await new Promise(r => setTimeout(r, 250)); }
    const after = (await chrome.storage.local.get('history')).history?.length || 0;
    await chrome.windows.remove(win.id);
    return { state: j?.state, error: j?.error, before, after, incognito: j?.incognito };
  }, `${base}/hls.html`);
  if (priv.skipped) check(false, `private window: ${priv.skipped}`);
  else check(priv.state === 'done' && priv.incognito && priv.after === priv.before, `private window: downloaded, not added to history ${JSON.stringify(priv)}`);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  try { await send('browser.close'); } catch { }
  ws?.close(); ff.kill(); server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall Firefox checks passed');
process.exit(failures ? 1 : 0);
