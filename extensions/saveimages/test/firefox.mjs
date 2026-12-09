// Firefox end-to-end test: installs dist/firefox (as built by scripts/build.mjs, plus host
// access granted up-front) into a real Firefox through WebDriver BiDi, finds the fixture's
// images through the real agent, saves them (originals, converted, ZIP) and captures an area
// through the real background page, and screenshots the extension pages.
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
const UUID = '7d1c0f9e-5e1b-4c43-9a55-2f3b6f0a1e01';
const EXT = `moz-extension://${UUID}`;

// Extension as shipped for Firefox, plus host access (normally activeTab from a user gesture).
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
// BiDi can't navigate a tab to moz-extension:// URLs, so the test build opens its own page
// (the test then drives that tab, and navigates it within the extension from inside).
fs.appendFileSync(path.join(ext, 'background.js'), "\nchrome.tabs.create({ url: 'pages/options.html?test', active: false });\n");
fs.mkdirSync(out, { recursive: true });

// Profile: fixed extension UUID (so its pages have a known URL) and a known download folder.
const profile = path.join(root, '.profile-firefox');
const downloads = path.join(profile, 'downloads');
fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(downloads, { recursive: true });
const prefs = {
  'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }),
  'browser.download.dir': downloads,
  'browser.download.folderList': 2,
  'browser.download.useDownloadDir': true,
  'browser.download.always_ask_before_handling_new_types': false,
  'browser.download.alwaysOpenPanel': false,
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
// "Run in Private Windows: Allow", as the add-ons manager would store it.
fs.writeFileSync(path.join(profile, 'extension-preferences.json'), JSON.stringify({ [GECKO_ID]: { permissions: ['internal:privateBrowsingAllowed'], origins: [] } }));

// Fixture server
const TYPES = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const f = path.join(root, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'image/jpeg' });
  if (f.endsWith('.html')) return res.end(fs.readFileSync(f, 'utf8').replaceAll('{{OTHER}}', `http://localhost:${server.address().port}`));
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

// Firefox + BiDi connection
const port = 9300 + Math.floor(Math.random() * 500);
const ff = spawn(firefoxBin, ['-profile', profile, '-no-remote', `--remote-debugging-port=${port}`, ...(headed ? [] : ['-headless']), 'about:blank'], {
  stdio: ['ignore', 'ignore', 'pipe'],
  // Lets BiDi script the extension's own (moz-extension://) pages in this throwaway profile.
  env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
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
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id); pending.delete(m.id);
    m.type === 'error' ? rej(new Error(`${m.error}: ${m.message}`)) : res(m.result);
  }
};
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
const newFiles = async (before, n, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) {
    const f = fs.readdirSync(downloads, { recursive: true }).filter(x => !before.has(x) && !x.endsWith('.part') && fs.statSync(path.join(downloads, x)).isFile());
    if (f.length >= n || Date.now() > end) return f.sort();
    await new Promise(r => setTimeout(r, 300));
  }
};
const snapshot = () => new Set(fs.readdirSync(downloads, { recursive: true }));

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
    if (!extTab) await new Promise(r => setTimeout(r, 200));
  }
  if (!extTab) throw new Error('extension page did not open');
  const nav = async (context, url) => {
    if (!url.startsWith(EXT)) return send('browsingContext.navigate', { context, url, wait: 'complete' });
    // BiDi refuses moz-extension:// targets: navigate from inside.
    await send('script.evaluate', { expression: `location.href = ${JSON.stringify(url)}`, target: { context }, awaitPromise: false });
    for (let i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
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

  // Finding images
  const url = `${base}/gallery.html`;
  await nav(page, url);
  await new Promise(r => setTimeout(r, 800));
  const scan = await inExt(async u => {
    const tab = (await chrome.tabs.query({})).find(t => t.url === u);
    const bg = await chrome.runtime.getBackgroundPage();
    const r = await bg.siScan(tab.id);
    return { tabId: tab.id, page: r.page, items: r.items.map(i => ({ url: i.url, source: i.source, w: i.w, h: i.h, format: i.format, alt: i.alt })) };
  }, url);
  const names = scan.items.map(i => i.url.replace(base, ''));
  const want = ['/img/hero-1600.jpg', '/img/lazy-photo.jpg', '/img/background.jpg', '/img/anim.gif', '/img/linked-full.jpg', '/img/poster.jpg', '/img/in-shadow.png', '/img/in-frame.png', '/img/photo.webp', '/img/vector.svg'];
  check(want.every(w => names.includes(w)) && names.some(n => n.startsWith('data:image/svg')), `scan: ${scan.items.length} images, all kinds (${want.filter(w => !names.includes(w)).join(', ') || 'none missing'})`);

  // Saving originals (downloads API, sub-folder)
  const pick = (...u) => u.map(x => scan.items.find(i => i.url.endsWith(x)));
  let before = snapshot();
  let res = await inExt(async (items, pg) => (await chrome.runtime.getBackgroundPage()).siSave(items, pg, { convertTo: 'original', zip: false, folder: 'si/{domain}' }), pick('/img/hero-1600.jpg', '/img/photo.webp', '/img/vector.svg'), scan.page);
  let files = await newFiles(before, 3);
  check(res.saved === 3 && ['si/127.0.0.1/hero-1600.jpg', 'si/127.0.0.1/photo.webp', 'si/127.0.0.1/vector.svg'].every(f => files.includes(f)), `save originals: ${files.join(', ')}`);

  // Converting + ZIP (the event page does the DOM work itself, no offscreen document)
  before = snapshot();
  res = await inExt(async (items, pg) => (await chrome.runtime.getBackgroundPage()).siSave(items, pg, { convertTo: 'png', zip: true }), pick('/img/hero-1600.jpg', '/img/photo.webp', '/img/vector.svg', '/img/graphic.png'), scan.page);
  files = await newFiles(before, 1);
  let zipOk = '';
  if (files[0]) zipOk = execFileSync('python3', ['-I', '-c', 'import sys,zipfile,io; from PIL import Image; z=zipfile.ZipFile(sys.argv[1]); print(",".join(n + ":" + Image.open(io.BytesIO(z.read(n))).format for n in z.namelist()))', path.join(downloads, files[0])]).toString().trim();
  check(res.saved === 4 && files[0] === 'Gallery fixture images.zip' && zipOk === 'hero-1600.png:PNG,photo.png:PNG,vector.png:PNG,graphic.png:PNG', `ZIP of 4 converted to PNG: ${files[0]} ${zipOk}`);

  // Area capture: drag on the page
  await send('browsingContext.activate', { context: page });
  await inExt(async id => { const bg = await chrome.runtime.getBackgroundPage(); globalThis.areaRes = null; bg.siCaptureArea(await chrome.tabs.get(id)).then(r => { globalThis.areaRes = r; }); return true; }, scan.tabId);
  await new Promise(r => setTimeout(r, 600));
  before = snapshot();
  await send('input.performActions', { context: page, actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [
    { type: 'pointerMove', x: 50, y: 100 }, { type: 'pointerDown', button: 0 }, { type: 'pointerMove', x: 200, y: 180, duration: 100 }, { type: 'pointerMove', x: 350, y: 300, duration: 100 }, { type: 'pointerUp', button: 0 }] }] });
  files = await newFiles(before, 1);
  let size = files[0] && execFileSync('python3', ['-I', '-c', 'import sys; from PIL import Image; print("%dx%d" % Image.open(sys.argv[1]).size)', path.join(downloads, files[0])]).toString().trim();
  check(files[0]?.endsWith('.png') && size === '300x200', `area capture: ${files[0]} ${size}`);

  // Extension pages (screenshots by the extension itself: BiDi can't capture privileged pages)
  const shot = async (name, u) => {
    await nav(extTab, u);
    await inExt(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true }));
    await new Promise(r => setTimeout(r, 1500));
    const png = await inExt(async () => chrome.tabs.captureVisibleTab());
    fs.writeFileSync(path.join(out, `firefox-ui-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    return (await send('script.evaluate', { expression: 'document.body.innerText', target: { context: extTab }, awaitPromise: false })).result.value;
  };
  const list = await shot('list', `${EXT}/pages/images.html?tab=${scan.tabId}`);
  check(/Download all \d+/.test(list), `image list: ${list.match(/\d+ images?[^\n]*/)?.[0]}`);
  const hasPanel = await send('script.evaluate', { expression: '!!document.getElementById("panel")', target: { context: extTab }, awaitPromise: false });
  check(hasPanel.result.value === true, 'image list: sidebar button offered (Firefox sidebar)');
  const opts = await shot('options', `${EXT}/pages/options.html`);
  check(/Private windows/.test(opts) && !/Chrome/.test(opts), 'options: Firefox wording, no “Chrome”');
  await shot('studio', `${EXT}/pages/studio.html?src=${encodeURIComponent(`${base}/img/hero-800.jpg`)}`);
  const ed = await send('script.evaluate', { expression: 'JSON.stringify(globalThis.siStudio?.get())', target: { context: extTab }, awaitPromise: false });
  check(JSON.parse(ed.result.value || 'null')?.w === 800, `editor opens the image (${ed.result.value})`);

  // Private windows: downloads from a private tab are private downloads.
  const priv = await inExt(async u => {
    if (!(await chrome.extension.isAllowedIncognitoAccess())) return { skipped: true };
    const win = await chrome.windows.create({ incognito: true, url: u });
    let tab;
    for (let i = 0; i < 50; i++) { [tab] = await chrome.tabs.query({ windowId: win.id }); if (tab?.status === 'complete' && tab.url === u) break; await new Promise(r => setTimeout(r, 200)); }
    const bg = await chrome.runtime.getBackgroundPage();
    const r = await bg.siScan(tab.id);
    const res = await bg.siSave([r.items.find(i => i.url.endsWith('/img/graphic.png'))], r.page, { convertTo: 'original', zip: false, folder: '' }, { incognito: tab.incognito });
    await new Promise(r => setTimeout(r, 1500));
    const [d] = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 });
    await chrome.windows.remove(win.id);
    return { saved: res.saved, incognito: d?.incognito, file: d?.filename.split('/').pop() };
  }, url);
  check(priv.skipped || (priv.saved === 1 && priv.incognito === true), `private window: saved as a private download ${JSON.stringify(priv)}`);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  try { await send('browser.close'); } catch { /* already gone */ }
  ws?.close();
  ff.kill();
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall Firefox checks passed');
process.exit(failures ? 1 : 0);
