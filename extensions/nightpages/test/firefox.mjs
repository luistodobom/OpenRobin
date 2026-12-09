// Firefox end-to-end test: installs dist/firefox (as built by scripts/build.mjs) into a real
// Firefox through WebDriver BiDi, opens the fixtures and checks every engine darkens them, that
// dark and native-dark sites are recognised, that turning off restores the page, and that the
// popup and settings pages load (screenshots in test/out/firefox-*.png).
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

// Extension exactly as shipped for Firefox (its manifest already asks for all sites).
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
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
  // Pages see a light system (the Mac running the test may be in dark mode).
  'layout.css.prefers-color-scheme.content-override': 1,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
// The all-sites access the user approves in Firefox's install prompt, as the add-ons manager
// stores it (BiDi installs skip the prompt).
fs.writeFileSync(path.join(profile, 'extension-preferences.json'), JSON.stringify({ [GECKO_ID]: { permissions: [], origins: ['<all_urls>'] } }));

// Fixture server
const server = http.createServer((req, res) => {
  const f = path.join(root, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(f, 'utf8').replaceAll('CROSS', ''));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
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
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const nav = async (context, url) => {
    if (!url.startsWith(EXT)) return send('browsingContext.navigate', { context, url, wait: 'complete' });
    await send('script.evaluate', { expression: `location.href = ${JSON.stringify(url)}`, target: { context }, awaitPromise: false });
    for (let i = 0; i < 50; i++) {
      await wait(200);
      const r = await send('script.evaluate', { expression: 'location.href + "|" + document.readyState', target: { context }, awaitPromise: false }).catch(() => null);
      if (r?.result?.value === `${url}|complete`) return;
    }
    throw new Error(`could not open ${url}`);
  };
  const inExt = async (fn, ...a) => {
    const r = await send('script.callFunction', {
      functionDeclaration: `async (...a) => JSON.stringify(await (${fn})(...a))`,
      arguments: a.map(v => ({ type: 'string', value: JSON.stringify(v) })),
      target: { context: extTab }, awaitPromise: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value);
  };
  const evalIn = async (context, expr) => (await send('script.evaluate', { expression: expr, target: { context }, awaitPromise: true })).result?.value;
  const shot = async (context, file) => { const { data } = await send('browsingContext.captureScreenshot', { context }); fs.writeFileSync(path.join(out, file), Buffer.from(data, 'base64')); };
  const setS = p => inExt(async p => { await chrome.storage.sync.set(JSON.parse(p)); return true; }, p);
  const pageInfo = () => evalIn(page, `JSON.stringify({ engine: document.documentElement.dataset.nightpages || null, state: document.documentElement.dataset.nightpagesState || null, bg: getComputedStyle(document.body).backgroundColor, color: getComputedStyle(document.body).color, ours: document.querySelectorAll('.nightpages').length, filter: getComputedStyle(document.documentElement).filter })`).then(JSON.parse);
  const lum = c => { const p = c.match(/[\d.]+/g).map(Number); const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]); };
  const DEF = await inExt(async () => { await import('/lib/settings.js'); return globalThis.NP.THEME_DEFAULTS; });

  await nav(page, `${base}/light.html`); await wait(1500);
  let info = await pageInfo();
  check(info.state === 'transform' && lum(info.bg) < 0.05 && lum(info.color) > 0.5, `Dynamic darkens the page (${JSON.stringify(info)})`);
  const xo = await evalIn(page, `getComputedStyle(document.getElementById('xo')).backgroundColor`);
  check(lum(xo) < 0.1, `cross-origin-style element darkened (${xo})`);
  const sbox = await evalIn(page, `getComputedStyle(document.getElementById('host').shadowRoot.getElementById('sbox')).backgroundColor`);
  check(lum(sbox) < 0.1, `shadow DOM darkened (${sbox})`);
  const later = await evalIn(page, `getComputedStyle(document.getElementById('cssinjs')).backgroundColor`);
  check(lum(later) < 0.1, `CSS-in-JS rule added later darkened (${later})`);
  await shot(page, 'firefox-dynamic.png');

  for (const engine of ['filter', 'filterPlus', 'static']) {
    await setS({ theme: { ...DEF, engine } }); await wait(800);
    info = await pageInfo();
    const ok = engine === 'static' ? lum(info.bg) < 0.05 : /invert|url/.test(info.filter);
    check(info.engine === engine && ok, `${engine} engine applies (${info.filter.slice(0, 60)} ${info.bg})`);
    await shot(page, `firefox-${engine}.png`);
  }
  await setS({ theme: DEF });
  await setS({ enabled: false }); await wait(700);
  info = await pageInfo();
  check(!info.engine && info.ours === 0 && lum(info.bg) > 0.9, `turning off restores the page (${JSON.stringify(info)})`);
  await setS({ enabled: true });

  await nav(page, `${base}/dark.html`); await wait(1500);
  check((await pageInfo()).state === 'dark', 'already-dark site left alone');
  await nav(page, `${base}/native.html`); await wait(1500);
  info = await pageInfo();
  check(info.state === 'native', `site's own dark theme used (${info.state}, ${info.bg})`);

  // Extension pages render without errors.
  await nav(extTab, `${EXT}/pages/options.html`); await wait(600);
  const opts = await evalIn(extTab, `JSON.stringify({ sections: document.querySelectorAll('section.settings').length, pdf: !!document.querySelector('[data-row="darkPdf"]'), font: document.querySelector('[data-row="theme.font"] input, [data-row="theme.font"] select')?.tagName })`).then(JSON.parse);
  check(opts.sections === 6 && !opts.pdf && opts.font === 'INPUT', `settings page: 6 sections, PDF row hidden, font is a text field (${JSON.stringify(opts)})`);
  await shot(extTab, 'firefox-options.png');
  await nav(page, `${base}/light.html`); await wait(800);
  const tabId = await inExt(async () => (await chrome.tabs.query({ url: '*://127.0.0.1/*' }))[0]?.id);
  await nav(extTab, `${EXT}/pages/popup.html?tab=${tabId}`); await wait(800);
  const pop = await evalIn(extTab, `document.getElementById('siteTitle').textContent + ' | ' + document.getElementById('siteNote').textContent`);
  check(/127\.0\.0\.1 \| On/.test(pop), `popup shows the site status (${pop})`);
  await shot(extTab, 'firefox-popup.png');
  await evalIn(extTab, `document.getElementById('siteRow').click()`); await wait(800);
  check(!(await pageInfo()).engine, 'popup site switch turns the site off');
  await evalIn(extTab, `document.getElementById('siteRow').click()`); await wait(800);
  check((await pageInfo()).state === 'transform', 'and back on');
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
