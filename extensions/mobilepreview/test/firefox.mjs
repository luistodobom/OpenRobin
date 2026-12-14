// Firefox end-to-end test: installs dist/firefox (as built by scripts/build.mjs, plus host
// access granted up-front) into a real Firefox through WebDriver BiDi, opens the preview on
// the fixtures and checks what the framed pages see, header rules, screenshots and the
// settings page. Screenshots go to test/out/firefox-*.png.
//
//   node test/firefox.mjs [--headed] [--firefox=/path/to/firefox]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, GECKO_ID } from '../scripts/build.mjs';
import { fixtureServer } from './lib.mjs';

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
fs.appendFileSync(path.join(ext, 'background.js'), "\nchrome.storage.local.set({ layout: { devices: [{ id: 'iphone-16-pro' }, { id: 'pixel-9' }], zoom: 'fit' } }).then(() => chrome.tabs.create({ url: 'pages/preview.html?url=' + encodeURIComponent(globalThis.MP_TEST_URL || ''), active: true }));\n");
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

const { server, base } = await fixtureServer();
fs.writeFileSync(path.join(ext, 'background.js'), `globalThis.MP_TEST_URL = ${JSON.stringify(`${base}/probe.html`)};\n` + fs.readFileSync(path.join(ext, 'background.js'), 'utf8'));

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
  // Runs `fn` (async, as source text) in a context and returns its JSON result.
  const run = async (context, fn, ...a) => {
    const r = await send('script.callFunction', {
      functionDeclaration: `async (...a) => JSON.stringify(await (${fn})(...a.map(x => JSON.parse(x))))`,
      arguments: a.map(v => ({ type: 'string', value: JSON.stringify(v) })),
      target: { context }, awaitPromise: true, userActivation: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value ?? 'null');
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const deviceContexts = async () => {
    const { contexts } = await send('browsingContext.getTree', { root: extTab });
    return contexts[0].children || [];
  };
  const waitLoaded = async () => {
    for (let i = 0; i < 100; i++) {
      const ok = await run(extTab, async () => window.mobilePreview?.instances.length > 0 && window.mobilePreview.instances.every(i => i.loaded || i.slot.querySelector('.msg'))).catch(() => false);
      if (ok) return sleep(500);
      await sleep(200);
    }
    throw new Error('devices did not load');
  };
  const pngOfTab = async name => {
    const png = await run(extTab, async () => { await chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true }); await new Promise(r => setTimeout(r, 500)); return chrome.tabs.captureVisibleTab(); });
    fs.writeFileSync(path.join(out, `firefox-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
  };

  await waitLoaded();
  const st = await run(extTab, async () => ({ access: mobilePreview.access, dnr: mobilePreview.headerRules, main: mobilePreview.mainWorld, browser: mobilePreview.browser }));
  check(st.access && st.browser === 'firefox', `preview opened with site access (${JSON.stringify(st)})`);
  check(st.dnr, 'header rules available');
  check(st.main, 'page-world device script registered (world: MAIN)');
  const kids = await deviceContexts();
  check(kids.length === 2, `two device frames (${kids.length})`);
  const probe = await Promise.all(kids.map(k => run(k.context, async () => ({ ...window.probe, iw: innerWidth, cls: document.documentElement.className, echo: await (await fetch('/echo-ua')).text() }))));
  console.log('     ', JSON.stringify(probe.map(p => ({ ua: p.ua.slice(13, 40), mtp: p.mtp, dpr: p.dpr, coarse: p.coarse, iw: p.iw, cls: p.cls }))));
  check(/iPhone OS/.test(probe[0].ua) && probe[0].dpr === 3 && probe[0].iw === 402, 'iPhone: user agent, pixel ratio and width in the page');
  check(probe[0].mtp === 5 && probe[0].coarse && probe[0].touchIn, 'iPhone: touch support and (pointer: coarse) in the page');
  check(/mp-touch/.test(probe[0].cls), 'touch emulation active in the frame');
  check(/iPhone OS/.test(probe[0].echo), `request User-Agent header is the iPhone’s (${probe[0].echo.slice(0, 40)})`);
  await pngOfTab('preview');

  // A page that forbids framing.
  await run(extTab, async u => mobilePreview.navigate(u), `${base}/probe.html?xfo=1`);
  await sleep(1500); await waitLoaded();
  const xfo = await Promise.all((await deviceContexts()).map(k => run(k.context, async () => !!window.probe).catch(() => false)));
  check(xfo.every(Boolean), `X-Frame-Options page displayed (${xfo})`);

  // Synced scrolling.
  const [k0, k1] = await deviceContexts();
  await run(k0.context, async () => { scrollTo(0, (document.scrollingElement.scrollHeight - innerHeight) / 2); return true; });
  await sleep(800);
  const fr = await Promise.all([k0, k1].map(k => run(k.context, async () => scrollY / (document.scrollingElement.scrollHeight - innerHeight))));
  check(fr.every(x => Math.abs(x - 0.5) < 0.03), `scroll synced (${fr.map(x => x.toFixed(2))})`);

  // Screenshot (captureVisibleTab + <a download>).
  const before = new Set(fs.readdirSync(downloads));
  await run(extTab, async () => { mobilePreview.screenshot([mobilePreview.instances[0]], { frame: true, format: 'png' }); return true; });
  let file;
  for (let i = 0; i < 40 && !file; i++) { file = fs.readdirSync(downloads).find(f => !before.has(f) && f.endsWith('.png')); if (!file) await sleep(300); }
  await sleep(1500); // the download may still be being written
  check(!!file && fs.statSync(path.join(downloads, file)).size > 3000, `screenshot saved (${file || 'nothing'})`);
  if (file) fs.copyFileSync(path.join(downloads, file), path.join(out, 'firefox-shot.png'));

  // Settings page: Firefox wording, recording options as Firefox supports them.
  await nav(extTab, `${EXT}/pages/options.html`);
  await sleep(800);
  const opts = await run(extTab, async () => document.body.innerText);
  check(/Firefox/.test(opts) && !/Chrome/.test(opts), 'settings: Firefox wording, no “Chrome”');
  await pngOfTab('options');
  await run(extTab, async () => { location.href = '/pages/preview.html'; return true; });
  await sleep(1500);
  const rules = await run(extTab, async () => (await chrome.declarativeNetRequest.getSessionRules()).length);
  check(rules >= 1, `rules present while a preview is open (${rules})`);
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
