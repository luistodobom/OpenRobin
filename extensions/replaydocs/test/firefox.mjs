// Firefox end-to-end test: installs dist/firefox (as built by scripts/build.mjs, plus host
// access granted up-front, which a real user gets from activeTab) into a real Firefox through
// WebDriver BiDi, replays stand-in documents served from a local server (test/lib.mjs), and
// checks the replay, Slides view, library and settings pages. Screenshots: test/out/firefox-*.png.
//
//   node test/firefox.mjs [--headed] [--firefox=/path/to/firefox]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, GECKO_ID } from '../scripts/build.mjs';
import { fakeDocsServer, fixture } from './lib.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const headed = args.includes('--headed');
const firefoxBin = args.find(a => a.startsWith('--firefox='))?.slice(10) || '/Applications/Firefox.app/Contents/MacOS/firefox';
const out = path.join(root, 'out');
const UUID = '5b0e3c1a-7a52-4d0f-9b8e-1c2d3e4f5a61';
const EXT = `moz-extension://${UUID}`;

const essay = fixture('essay'), slides = fixture('slides');
const { server, base } = await fakeDocsServer({ ESSAY1: { fx: essay }, SLIDES1: { fx: slides } });

// Extension as shipped for Firefox, plus host access (normally activeTab from a user gesture).
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
// BiDi can't navigate a tab to moz-extension:// URLs, so the test build opens its own page.
fs.appendFileSync(path.join(ext, 'background.js'), "\nchrome.tabs.create({ url: 'pages/library.html', active: true });\n");
fs.mkdirSync(out, { recursive: true });

const profile = path.join(root, '.profile-firefox');
fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(profile, { recursive: true });
const prefs = {
  'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }),
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

const port = 9300 + Math.floor(Math.random() * 500);
const ff = spawn(firefoxBin, ['-profile', profile, '-no-remote', `--remote-debugging-port=${port}`, ...(headed ? [] : ['-headless']), 'about:blank'], {
  stdio: ['ignore', 'ignore', 'pipe'],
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

try {
  await send('session.new', { capabilities: {} });
  const { extension } = await send('webExtension.install', { extensionData: { type: 'path', path: ext } });
  check(extension === GECKO_ID, `installed ${extension}`);

  let extTab;
  for (let i = 0; i < 50 && !extTab; i++) {
    const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
    extTab = contexts.find(c => c.url.startsWith(EXT))?.context;
    if (!extTab) await sleep(200);
  }
  if (!extTab) throw new Error('extension page did not open');

  const run = async (context, fn, ...a) => {
    const r = await send('script.callFunction', {
      functionDeclaration: `async (...a) => JSON.stringify(await (${fn})(...a.map(x => JSON.parse(x))))`,
      arguments: a.map(v => ({ type: 'string', value: JSON.stringify(v) })),
      target: { context }, awaitPromise: true, userActivation: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value ?? 'null');
  };
  const nav = async (context, url) => {
    await send('script.evaluate', { expression: `location.href = ${JSON.stringify(url)}`, target: { context }, awaitPromise: false });
    for (let i = 0; i < 50; i++) {
      await sleep(200);
      const r = await send('script.evaluate', { expression: 'location.href + "|" + document.readyState', target: { context }, awaitPromise: false }).catch(() => null);
      if (r?.result?.value === `${url}|complete`) return;
    }
    throw new Error(`could not open ${url}`);
  };
  const shot = async (context, name) => {
    const { data } = await send('browsingContext.captureScreenshot', { context });
    fs.writeFileSync(path.join(out, `firefox-${name}.png`), Buffer.from(data, 'base64'));
  };

  // Open a stand-in document in its own tab, then the replay page for that tab.
  const replayOf = async (docPath) => {
    const { context: docTab } = await send('browsingContext.create', { type: 'tab' });
    await send('browsingContext.navigate', { context: docTab, url: `${base}${docPath}`, wait: 'complete' });
    const tabId = await run(extTab, async u => (await chrome.tabs.query({})).find(t => t.url === u)?.id, `${base}${docPath}`);
    const probe = await run(extTab, async id => { try { const [r] = await chrome.scripting.executeScript({ target: { tabId: id }, func: () => location.href }); return r?.result; } catch (e) { return 'ERR ' + e.message + ' ' + JSON.stringify(await chrome.permissions.getAll()); } }, tabId);
    if (process.env.DEBUG) console.log('probe', tabId, probe);
    await nav(extTab, `${EXT}/pages/replay.html?tab=${tabId}`);
    for (let i = 0; i < 100; i++) {
      const ready = await run(extTab, () => !document.getElementById('app').hidden || !document.getElementById('errorBox').hidden);
      if (ready) break;
      await sleep(200);
    }
    return docTab;
  };

  const d1 = await replayOf('/document/d/ESSAY1/edit');
  const s = await run(extTab, () => ({
    n: rdState.log?.n, err: document.getElementById('errorBox').hidden ? '' : document.getElementById('errText').textContent,
    sessions: rdState.a?.sessions.length, events: rdState.a?.events.map(e => e.type), text: rdState.rp?.seek(rdState.log.n).buf(0).text,
  }));
  check(s.n === essay.changelog.length, `essay loaded in Firefox (${s.n} edits) ${s.err}`);
  check(s.sessions === 3 && s.events.includes('paste') && s.events.includes('move'), `analysis: ${s.sessions} sessions, ${s.events}`);
  check(s.text === essay.expect.text, 'final text matches');
  await run(extTab, () => { document.getElementById('startBtn').click(); document.getElementById('playBtn').click(); });
  await sleep(1200);
  const pos = await run(extTab, () => { document.getElementById('playBtn').click(); return rdState.pos; });
  check(pos > 5, `playback advances (${pos})`);
  await run(extTab, () => { document.querySelector('[data-color="source"]').click(); document.querySelector('#events .row-btn').click(); });
  await sleep(300);
  await shot(extTab, 'replay');
  await send('browsingContext.close', { context: d1 });

  const d2 = await replayOf('/presentation/d/SLIDES1/edit');
  const sl = await run(extTab, () => document.querySelectorAll('#paper .slide').length);
  check(sl === 2, `slides rendered (${sl})`);
  await shot(extTab, 'slides');
  await send('browsingContext.close', { context: d2 });

  await nav(extTab, `${EXT}/pages/library.html`);
  await sleep(500);
  const rows = await run(extTab, () => document.querySelectorAll('.doc-row').length);
  check(rows === 2, `library lists both (${rows})`);
  await shot(extTab, 'library');

  await nav(extTab, `${EXT}/pages/options.html`);
  await sleep(300);
  const opts = await run(extTab, () => ({ rows: document.querySelectorAll('.row').length, sc: !!document.getElementById('navShortcuts') }));
  check(opts.rows >= 10, `settings page (${opts.rows} rows)`);
  await shot(extTab, 'options');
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
