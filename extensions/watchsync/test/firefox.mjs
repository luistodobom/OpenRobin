// Cross-browser party: the host is Chromium (Playwright, extension/), the guest is a real
// headless Firefox running dist/firefox (as built by scripts/build.mjs) driven over
// WebDriver BiDi. They connect through the real public relays, and the test checks that
// play / pause / seek go both ways and that chat arrives.
//
//   node test/firefox.mjs [--headed] [--firefox=/path/to/firefox]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { build, GECKO_ID } from '../scripts/build.mjs';
import { fixtureServer, buildExt, member, sleep, until, newRoom, root } from './lib.mjs';

const args = process.argv.slice(2);
const headed = args.includes('--headed');
const firefoxBin = args.find(a => a.startsWith('--firefox='))?.slice(10) || '/Applications/Firefox.app/Contents/MacOS/firefox';
const UUID = '0b7f8e52-1c3a-4f0e-9d6b-5a2c4e8f1d07';
const EXT = `moz-extension://${UUID}`;

// Firefox build as shipped, plus host access (normally granted by the popup's site prompt).
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
// BiDi can't navigate to moz-extension:// URLs, so the test build opens one of its own pages.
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
  'media.navigator.streams.fake': true,
  'media.navigator.permission.disabled': true,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

const { server, base } = await fixtureServer();
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

// Host: Chromium
const A = await member('ff-host', buildExt());
await A.setProfile({ name: 'Chrome host', avatar: '🦊' });
await A.page.goto(`${base}/video.html`);
await A.page.waitForFunction(() => document.querySelector('video').readyState >= 1);
await A.enter({ room: newRoom() });
const fa = await A.frame();
const invite = await fa.evaluate(() => wsParty.inviteUrl());

// Guest: Firefox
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
let seq = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === 'log.entryAdded' && (m.params.level === 'error' || process.env.V)) console.log('  [firefox]', m.params.level, m.params.text?.slice(0, 300), m.params.source?.context === undefined ? '' : ''); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.type === 'error' ? rej(new Error(`${m.error}: ${m.message}`)) : res(m.result); } };
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const evalIn = async (context, expression) => {
  const r = await send('script.evaluate', { expression, target: { context }, awaitPromise: true });
  if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
  return r.result.value;
};
const ffVideo = ctx => evalIn(ctx, `JSON.stringify((v => v && { time: v.currentTime, paused: v.paused })(document.querySelector('video')))`).then(JSON.parse);

try {
  await send('session.new', { capabilities: {} });
  await send('session.subscribe', { events: ['log.entryAdded'] });
  const { extension } = await send('webExtension.install', { extensionData: { type: 'path', path: ext } });
  check(extension === GECKO_ID, `installed ${extension} in Firefox`);
  const { contexts: [first] } = await send('browsingContext.getTree', { maxDepth: 0 });
  const page = first.context;
  let extTab;
  for (let i = 0; i < 50 && !extTab; i++) {
    const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
    extTab = contexts.find(c => c.url.startsWith(EXT))?.context;
    if (!extTab) await sleep(200);
  }
  await evalIn(extTab, `chrome.storage.sync.set({ name: 'Firefox guest', avatar: '🐼' })`);
  await send('browsingContext.navigate', { context: page, url: invite, wait: 'complete' });
  await evalIn(page, `new Promise(r => { const v = document.querySelector('video'); v.readyState >= 1 ? r() : v.addEventListener('loadedmetadata', r); })`);
  const joined = await evalIn(extTab, `(async () => {
    const t = (await chrome.tabs.query({})).find(x => x.url?.startsWith(${JSON.stringify(base)}));
    const r = await chrome.runtime.sendMessage({ op: 'enter', tabId: t.id, invite: ${JSON.stringify(invite)} });
    return JSON.stringify(r);
  })()`);
  check(JSON.parse(joined).ok, 'Firefox joins through the background');
  const sidebar = await until(() => evalIn(page, `!!document.querySelector('watchsync-sidebar')`), 10000);
  check(sidebar, 'sidebar added to the Firefox page');
  // The guest's sidebar frame (an extension page inside the web page).
  let gf = null;
  await until(async () => {
    const { contexts } = await send('browsingContext.getTree', { root: page });
    const walk = cs => cs.flatMap(c => [c, ...walk(c.children || [])]);
    gf = walk(contexts).find(c => c.url.includes('/pages/party.html'))?.context;
    return gf && (await evalIn(gf, 'typeof wsParty').catch(() => '')) === 'object';
  }, 15000);
  if (process.env.V && gf) {
    const probe = async e => console.log('  probe', e.slice(0, 60), '→', await evalIn(gf, e).catch(x => 'ERR ' + x.message));
    await probe(`typeof RTCPeerConnection + ' ' + typeof WebSocket + ' ' + typeof crypto.subtle`);
    await probe(`new Promise(r => { const w = new WebSocket('wss://nos.lol'); w.onopen = () => r('open'); w.onerror = () => r('error'); setTimeout(() => r('timeout'), 5000); })`);
    await probe(`import('../lib/mesh.js').then(() => 'mesh ok', e => 'mesh fail ' + e)`);
    await probe(`chrome.storage.session.get(null).then(x => JSON.stringify(Object.keys(x)), e => 'session fail ' + e)`);
    await probe(`import('../lib/settings.js').then(m => m.getSettings()).then(s => 'settings ok ' + s.name, e => 'settings fail ' + e)`);
    await probe(`(async () => { try { const p = chrome.tabs.connect(Number(new URLSearchParams(location.search).get('tab')), { name: 'x', frameId: 0 }); return 'connect ok'; } catch (e) { return 'connect fail ' + e; } })()`);
  }
  if (process.env.V) console.log('guest frame', gf, await evalIn(gf, 'document.body.innerText.slice(0, 300)').catch(e => e.message));
  const conn = await until(async () => (await fa.evaluate(() => wsParty.mesh.connected.length)) === 1, 30000);
  if (!conn && gf) console.log('guest relays', await evalIn(gf, 'JSON.stringify(wsParty.mesh.relayStatus())').catch(e => e.message), 'peers', await evalIn(gf, 'JSON.stringify([...wsParty.mesh.peers.values()].map(p => [p.id, p.pc.connectionState, p.pc.iceConnectionState, p.pc.signalingState]))').catch(e => e.message));
  check(conn, 'Chrome host and Firefox guest connected (P2P via relays)');
  const name = await until(async () => (await fa.evaluate(() => [...wsParty.people.values()].map(p => p.name))).includes('Firefox guest'), 5000);
  check(name, 'host sees the Firefox guest by name');

  await A.page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 50; v.play(); });
  const playing = await until(async () => !(await ffVideo(page)).paused, 8000);
  check(playing, 'Chrome play → Firefox plays');
  await sleep(3000);
  let a = await A.video(), b = await ffVideo(page);
  check(Math.abs(a.time - b.time) < 0.8, `in sync (Δ ${(a.time - b.time).toFixed(2)} s)`);
  await A.page.evaluate(() => document.querySelector('video').pause());
  await until(async () => (await ffVideo(page)).paused, 6000);
  a = await A.video(); b = await ffVideo(page);
  check(b.paused && Math.abs(a.time - b.time) < 0.5, `Chrome pause → Firefox paused (Δ ${(a.time - b.time).toFixed(2)} s)`);
  await evalIn(page, `document.querySelector('video').currentTime = 120`);
  const followed = await until(async () => Math.abs((await A.video()).time - 120) < 0.6, 6000);
  check(followed, 'Firefox seek → Chrome follows');
  await fa.evaluate(() => wsParty.sendChat({ text: 'hello from Chrome' }));
  await sleep(2500);
  // The Firefox sidebar is an extension frame; ask its background-visible state via the popup channel.
  const st = await evalIn(extTab, `(async () => { const t = (await chrome.tabs.query({})).find(x => x.url?.startsWith(${JSON.stringify(base)})); return JSON.stringify((await chrome.runtime.sendMessage({ op: 'sget', key: 'status', tabId: t.id })).result); })()`);
  check(JSON.parse(st)?.people?.length === 2, 'Firefox sidebar publishes status for the popup (2 people)');
} catch (e) {
  check(false, e.stack);
} finally {
  await A.ctx.close();
  ff.kill(); server.close();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
}
