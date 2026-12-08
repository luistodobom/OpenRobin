// Firefox end-to-end test: installs dist/firefox (as built by scripts/build.mjs, plus host
// access granted up-front) into a real Firefox through WebDriver BiDi, captures fixtures
// through the real pipeline and writes the PDFs to test/out/firefox-*.pdf (see test/check.py).
// Also checks auto-download, the viewer/options/popup pages, and that hi-res is hidden.
//
//   node test/firefox.mjs [--headed] [--firefox=/path/to/firefox]
import { spawn } from 'child_process';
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
fs.appendFileSync(path.join(ext, 'background.js'), "\nchrome.tabs.create({ url: 'pages/files.html?test', active: false });\n");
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
const server = http.createServer((req, res) => {
  const f = path.join(root, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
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
  const navWeb = (context, url) => send('browsingContext.navigate', { context, url, wait: 'complete' });
  // Extension pages: navigate from inside (BiDi refuses moz-extension:// targets).
  const nav = async (context, url) => {
    if (!url.startsWith(EXT)) return navWeb(context, url);
    await send('script.evaluate', { expression: `location.href = ${JSON.stringify(url)}`, target: { context }, awaitPromise: false });
    for (let i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
      const r = await send('script.evaluate', { expression: 'location.href + "|" + document.readyState', target: { context }, awaitPromise: false }).catch(() => null);
      if (r?.result?.value === `${url}|complete`) return;
    }
    throw new Error(`could not open ${url}`);
  };
  // Runs `fn` (async, as source text) in the extension's own page and returns its JSON result.
  const inExt = async (fn, ...a) => {
    const r = await send('script.callFunction', {
      functionDeclaration: `async (...a) => JSON.stringify(await (${fn})(...a))`,
      arguments: a.map(v => ({ type: 'string', value: JSON.stringify(v) })),
      target: { context: extTab }, awaitPromise: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value);
  };

  const capture = async (name, fixture, overrides = {}, pdf = {}) => {
    await nav(page, `${base}/${fixture}`);
    await send('browsingContext.activate', { context: page });
    const res = await inExt(async (url, overrides, pdf) => {
      url = JSON.parse(url); overrides = JSON.parse(overrides); pdf = JSON.parse(pdf);
      const tab = (await chrome.tabs.query({})).find(t => t.url === url);
      const bg = await chrome.runtime.getBackgroundPage();
      const t0 = Date.now();
      const id = await bg.ptpCapture(tab.id, overrides);
      const ms = Date.now() - t0;
      const status = bg.ptpStatus(tab.id);
      if (!id) return { error: status?.error || 'no capture' };
      const { getCapture } = await import('/lib/db.js');
      const { getSettings } = await import('/lib/settings.js');
      const { exportPDF } = await import('/lib/export.js');
      const rec = await getCapture(id);
      const blob = await exportPDF(rec, { ...(await getSettings()), ...pdf });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { id, ms, width: rec.width, height: rec.height, scale: rec.scale, text: rec.text.length, links: rec.links.length, capturedWith: rec.capturedWith, pdf: btoa(bin) };
    }, `${base}/${fixture}`, overrides, pdf);
    if (res.error) { check(false, `${name}: ${res.error}`); return null; }
    fs.writeFileSync(path.join(out, `firefox-${name}.pdf`), Buffer.from(res.pdf, 'base64'));
    check(res.height > 0 && res.text > 0, `${name}: ${res.width}x${res.height} @${res.scale}x, ${res.text} text runs, ${res.links} links, ${res.ms} ms`);
    return res;
  };

  // Capture cases (mirroring test/run.mjs where it matters)
  await capture('long', 'long.html');
  await capture('long-a4-margins', 'long.html', {}, { paperSize: 'a4', marginMm: 12, pdfHeader: true, pdfFooter: true });
  await capture('app', 'app.html');
  await capture('feed', 'feed.html');
  await capture('dark-nobg', 'dark.html', { removeBackgrounds: true });
  await capture('tables', 'tables.html');
  await capture('thread', 'thread.html');
  await capture('visible', 'long.html', { visibleOnly: true });
  const hr = await capture('hires-request', 'long.html', { hiRes: true });
  check(hr && !hr.capturedWith.hiRes, 'hi-res override is ignored (no debugger API in Firefox)');

  // Page restored after capture (scroll position, fixed elements)
  const restored = await send('script.evaluate', { expression: 'JSON.stringify([scrollY, !!window.__ptpAgent])', target: { context: page }, awaitPromise: false });
  check(JSON.parse(restored.result.value)[0] === 0, `page scroll restored (${restored.result.value})`);

  // Auto-download without an offscreen document
  await inExt(async () => chrome.storage.sync.set({ autoDownload: 'pdf' }));
  const before = new Set(fs.readdirSync(downloads));
  await nav(page, `${base}/long.html`);
  await send('browsingContext.activate', { context: page });
  const autoId = await inExt(async url => {
    const tab = (await chrome.tabs.query({})).find(t => t.url === JSON.parse(url));
    return (await chrome.runtime.getBackgroundPage()).ptpCapture(tab.id);
  }, `${base}/long.html`);
  let file;
  for (let i = 0; i < 60 && !file; i++) {
    file = fs.readdirSync(downloads).find(f => !before.has(f) && f.endsWith('.pdf'));
    if (!file) await new Promise(r => setTimeout(r, 500));
  }
  check(autoId && file && fs.statSync(path.join(downloads, file)).size > 10000, `auto-download saved ${file || 'nothing'}`);
  if (file) fs.copyFileSync(path.join(downloads, file), path.join(out, 'firefox-autodownload.pdf'));
  await inExt(async () => chrome.storage.sync.set({ autoDownload: 'none' }));

  // Viewer download button (chrome.downloads from an extension page)
  const lastId = autoId;
  await nav(extTab, `${EXT}/pages/result.html?id=${lastId}`);
  await new Promise(r => setTimeout(r, 1500));
  const before2 = new Set(fs.readdirSync(downloads));
  await send('script.evaluate', { expression: 'document.getElementById("dlPdf").click()', target: { context: extTab }, awaitPromise: false, userActivation: true });
  let file2;
  for (let i = 0; i < 60 && !file2; i++) {
    file2 = fs.readdirSync(downloads).find(f => !before2.has(f) && f.endsWith('.pdf'));
    if (!file2) await new Promise(r => setTimeout(r, 500));
  }
  check(!!file2, `viewer PDF button downloaded ${file2 || 'nothing'}`);

  // UI pages: no hi-res controls, Firefox wording, screenshots for a look
  const shot = async (name, url) => {
    await nav(extTab, url);
    await inExt(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true }));
    await new Promise(r => setTimeout(r, 800));
    // BiDi can't screenshot privileged pages; the extension can (it has <all_urls> here).
    const png = await inExt(async () => chrome.tabs.captureVisibleTab());
    fs.writeFileSync(path.join(out, `firefox-ui-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    const r = await send('script.evaluate', { expression: 'document.body.innerText', target: { context: extTab }, awaitPromise: false });
    return r.result.value;
  };
  const opts = await shot('options', `${EXT}/pages/options.html`);
  check(!/High-resolution/.test(opts), 'options: no hi-res setting');
  check(/Auto-download/.test(opts), 'options: auto-download offered');
  check(/Private windows/.test(opts) && !/Chrome/.test(opts), 'options: Firefox wording, no “Chrome”');
  const popup = await shot('popup', `${EXT}/pages/popup.html`);
  check(!/High resolution/.test(popup), 'popup: no hi-res toggle');
  await shot('files', `${EXT}/pages/files.html`);
  await shot('viewer', `${EXT}/pages/result.html?id=${lastId}`);

  const menus = await inExt(async () => {
    const bg = await chrome.runtime.getBackgroundPage();
    return typeof bg.ptpCapture;
  });
  check(menus === 'function', 'background test hooks reachable');

  // Private windows ("spanning" incognito): the capture opens in the private window's viewer,
  // is listed only there, and is deleted when the last private window closes.
  const priv = await inExt(async url => {
    url = JSON.parse(url);
    if (!(await chrome.extension.isAllowedIncognitoAccess())) return { skipped: 'not allowed in private windows' };
    const win = await chrome.windows.create({ incognito: true, url });
    for (let i = 0; i < 50; i++) {
      const [t] = await chrome.tabs.query({ windowId: win.id });
      if (t?.status === 'complete' && t.url === url) break;
      await new Promise(r => setTimeout(r, 200));
    }
    const [tab] = await chrome.tabs.query({ windowId: win.id, active: true });
    const bg = await chrome.runtime.getBackgroundPage();
    const id = await bg.ptpCapture(tab.id);
    return { id, windowId: win.id };
  }, `${base}/long.html`);
  if (priv.skipped) check(false, `private window: ${priv.skipped}`);
  else {
    check(!!priv.id, 'private window: captured');
    // The viewer opened in the private window: does it see the capture?
    let viewer;
    for (let i = 0; i < 50 && !viewer; i++) {
      const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
      viewer = contexts.find(c => c.url.includes(`result.html?id=${priv.id}`))?.context;
      if (!viewer) await new Promise(r => setTimeout(r, 200));
    }
    await new Promise(r => setTimeout(r, 1500));
    const v = viewer && await send('script.evaluate', { expression: 'JSON.stringify({ incog: chrome.extension.inIncognitoContext, title: document.getElementById("title")?.textContent || document.title, body: document.body.innerText.slice(0, 200) })', target: { context: viewer }, awaitPromise: false });
    const info = v ? JSON.parse(v.result.value) : null;
    check(info?.incog && /long article/i.test(info.title + info.body), `private window: viewer shows the capture (${JSON.stringify(info)?.slice(0, 160)})`);
    const lists = await inExt(async () => {
      const { listCaptures } = await import('/lib/db.js');
      return (await listCaptures()).map(c => c.private);
    });
    check(lists.filter(Boolean).length === 1, `private window: capture tagged private (${lists.filter(Boolean).length})`);
    await nav(extTab, `${EXT}/pages/files.html`);
    const regular = await send('script.evaluate', { expression: 'document.getElementById("summary")?.textContent', target: { context: extTab }, awaitPromise: false });
    check(regular.result.value.startsWith(`${lists.length - 1} capture`), `regular window lists only regular captures (${regular.result.value})`);
    await inExt(async w => { await chrome.windows.remove(JSON.parse(w)); return true; }, priv.windowId);
    await new Promise(r => setTimeout(r, 1500));
    const after = await inExt(async () => (await (await import('/lib/db.js')).listCaptures()).filter(c => c.private).length);
    check(after === 0, `private captures deleted when the private window closed (${after} left)`);
  }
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
