// Firefox: installs dist/firefox (as built by scripts/build.mjs) into a real headless Firefox,
// driven over WebDriver BiDi with no extra dependencies, and checks the overlay, the keys,
// pitch (through the ScriptProcessor fallback or the worklet), the in-page panel and the
// settings page.
//
//   node test/firefox.mjs [--headed] [--firefox=/path/to/firefox]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { build, GECKO_ID } from '../scripts/build.mjs';
import { fixtureServer, sleep, until, root } from './lib.mjs';

const args = process.argv.slice(2);
const headed = args.includes('--headed');
const firefoxBin = args.find(a => a.startsWith('--firefox='))?.slice(10) || '/Applications/Firefox.app/Contents/MacOS/firefox';
const UUID = '6c1d1f9e-6a0b-4c55-9a51-3b7f0c9e2d41';
const EXT = `moz-extension://${UUID}`;

// Firefox build as shipped, plus the test bridge, host access granted up front (Firefox asks
// at install time) and an extension page opened on start (BiDi can't navigate to moz-extension:).
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
fs.copyFileSync(path.join(root, 'bridge.js'), path.join(ext, 'content', 'bridge.js'));
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
mf.content_scripts[0].js.unshift('content/bridge.js');
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
fs.appendFileSync(path.join(ext, 'background.js'), "\nchrome.tabs.create({ url: 'pages/options.html?test', active: false });\n");

const profile = path.join(root, '.profile-firefox');
fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(profile, { recursive: true });
const prefs = {
  'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }),
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'media.autoplay.default': 0,
  'media.autoplay.blocking_policy': 0,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

const { server, base } = await fixtureServer();
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? '✓' : '✗'} ${what}`); if (!ok) failures++; };

const port = 9300 + Math.floor(Math.random() * 500);
const ff = spawn(firefoxBin, ['-profile', profile, '-no-remote', `--remote-debugging-port=${port}`, ...(headed ? [] : ['-headless']), 'about:blank'], {
  stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
});
let stderr = ''; ff.stderr.on('data', d => { stderr += d; });
let ws;
for (const deadline = Date.now() + 30000; ;) {
  try { ws = new WebSocket(`ws://127.0.0.1:${port}/session`); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; }); break; }
  catch { if (Date.now() > deadline) throw new Error(`Firefox did not start:\n${stderr}`); await sleep(300); }
}
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.method === 'log.entryAdded' && m.params.level === 'error' && /playspeed|moz-extension/i.test(JSON.stringify(m.params))) errors.push(m.params.text?.slice(0, 200));
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.type === 'error' ? rej(new Error(`${m.error}: ${m.message}`)) : res(m.result); }
};
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const evalIn = async (context, expression) => {
  const r = await send('script.evaluate', { expression, target: { context }, awaitPromise: true });
  if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
  return r.result.value;
};
// Call an agent test hook through the bridge content script.
let n = 0;
const agent = (ctx, fn, ...a) => evalIn(ctx, `new Promise((res, rej) => { const id = 'f${++n}';
  const on = e => { if (e.data?.psTestReply !== id) return; removeEventListener('message', on); e.data.err ? rej(e.data.err) : res(JSON.stringify(e.data.r)); };
  addEventListener('message', on); postMessage({ psTest: id, fn: ${JSON.stringify(fn)}, args: ${JSON.stringify(a)} }, '*'); setTimeout(() => rej('no agent'), 8000); })`).then(JSON.parse);
const rate = ctx => evalIn(ctx, `document.querySelector('video').playbackRate`);
const key = (ctx, k) => send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'kb', actions: [{ type: 'keyDown', value: k }, { type: 'keyUp', value: k }] }] });
const walk = cs => cs.flatMap(c => [c, ...walk(c.children || [])]);

try {
  await send('session.new', { capabilities: {} });
  await send('session.subscribe', { events: ['log.entryAdded'] });
  const { extension } = await send('webExtension.install', { extensionData: { type: 'path', path: ext } });
  check(extension === GECKO_ID, `installed ${extension} in Firefox`);
  const { contexts: [first] } = await send('browsingContext.getTree', { maxDepth: 0 });
  const page = first.context;
  const extTab = await until(async () => (await send('browsingContext.getTree', { maxDepth: 0 })).contexts.find(c => c.url.startsWith(EXT))?.context, 10000);
  check(extTab && await until(() => evalIn(extTab, 'globalThis.psOptions?.ready === true')), 'settings page loads');

  await send('browsingContext.navigate', { context: page, url: `${base}/video.html`, wait: 'complete' });
  await evalIn(page, `new Promise(r => { const v = document.querySelector('video'); v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r); })`);
  const snap = await until(async () => { const s = await agent(page, 'snapshot'); return s.hasMedia ? s : null; }, 10000);
  check(snap, 'content script finds the video');
  const ov = await agent(page, 'overlays');
  check(ov.length === 1, 'overlay added to the video');

  await send('input.performActions', { context: page, actions: [{ type: 'pointer', id: 'm', actions: [{ type: 'pointerMove', x: 1100, y: 600 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  await key(page, '+'); await key(page, '+');
  check(await rate(page) === 1.5, `“+” key twice → 1.5× (${await rate(page)})`);
  await key(page, '*');
  check(await rate(page) === 1, '“*” resets to 1×');

  await evalIn(page, `(v => { v.muted = false; v.currentTime = 1; return v.play(); })(document.querySelector('video'))`);
  await agent(page, 'patch', { semis: 12 });
  const pk = await until(async () => { const p = await agent(page, 'peak'); return p && Math.abs(p.hz - 880) < 10 ? p : null; }, 8000) || await agent(page, 'peak');
  check(pk && Math.abs(pk.hz - 880) < 10, `pitch +12 → 880 Hz in Firefox (${pk?.hz?.toFixed(1)} Hz via ${pk?.mode})`);
  await agent(page, 'patch', { semis: 0 });

  await agent(page, 'act', 'setLoop', { a: 5, b: 6.5, on: true });
  await evalIn(page, `document.querySelector('video').currentTime = 5`);
  await sleep(3500);
  const t = await evalIn(page, `document.querySelector('video').currentTime`);
  check(t >= 4.9 && t <= 6.7, `A–B loop holds (t = ${t.toFixed(2)})`);
  await agent(page, 'act', 'setLoop', { on: false });

  await agent(page, 'act', 'panel');
  const pf = await until(async () => walk((await send('browsingContext.getTree', { root: page })).contexts).find(c => c.url.includes('/pages/panel.html'))?.context, 8000);
  check(pf, 'in-page panel opens');
  const shown = pf && await until(() => evalIn(pf, `!document.getElementById('main').hidden && document.getElementById('speedOut').textContent`), 8000);
  check(shown === '1.00×', `panel connected to the player (${shown})`);
  if (pf) {
    await evalIn(pf, `document.querySelector('#presets [data-v="1.25"]').click()`);
    await sleep(300);
    check(await rate(page) === 1.25, 'panel preset changes the speed');
  }
  check(errors.length === 0, `no extension errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  check(false, e.stack);
} finally {
  ff.kill(); server.close();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
}
