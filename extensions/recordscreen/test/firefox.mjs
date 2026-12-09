// Firefox end-to-end test: installs dist/firefox (as built by scripts/build.mjs) into a real
// Firefox through WebDriver BiDi with fake media devices, then records the screen (recorder
// window, as Firefox has no tab capture or offscreen documents) and the camera, exports from
// the editor, and screenshots the extension pages. Outputs go to test/out/firefox-*.
//
//   node test/firefox.mjs [--headed] [--screen] [--firefox=/path/to/firefox]
import { spawn } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, GECKO_ID } from '../scripts/build.mjs';
import { probe, frame } from './lib.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const headed = args.includes('--headed');
// Firefox has no fake screen: with prompts disabled it shares a real window of this computer,
// so the screen recording runs only when asked for (watch it, and delete the output after).
const withScreen = args.includes('--screen');
const firefoxBin = args.find(a => a.startsWith('--firefox='))?.slice(10) || '/Applications/Firefox.app/Contents/MacOS/firefox';
const out = path.join(root, 'out');
const UUID = '5b0f3c2a-8f0e-4d7a-9c1e-6a2d4e8b7f10';
const EXT = `moz-extension://${UUID}`;

// Extension as shipped for Firefox. BiDi can't navigate a tab to moz-extension:// URLs, so the
// test build opens its own page, which the test drives.
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
fs.appendFileSync(path.join(ext, 'background.js'), "\nchrome.tabs.create({ url: 'pages/library.html?test', active: false });\n");
fs.mkdirSync(out, { recursive: true });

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
  // Fake camera, microphone and screen, no permission prompts.
  'media.navigator.streams.fake': true,
  'media.navigator.permission.disabled': true,
  'media.autoplay.default': 0,
  'full-screen-api.warning.timeout': 0,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

const server = http.createServer((req, res) => {
  const f = path.join(root, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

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
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

try {
  await send('session.new', { capabilities: {} });
  const { extension } = await send('webExtension.install', { extensionData: { type: 'path', path: ext } });
  check(extension === GECKO_ID, `installed ${extension}`);

  const { contexts: [first] } = await send('browsingContext.getTree', { maxDepth: 0 });
  const page = first.context;
  const findCtx = async (pred, ms = 10000) => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
      const c = contexts.find(c => pred(c.url));
      if (c) return c.context;
      await sleep(200);
    }
    return null;
  };
  const extTab = await findCtx(u => u.startsWith(`${EXT}/pages/library.html`));
  if (!extTab) throw new Error('extension page did not open');
  const evalIn = async (context, expression, userActivation = false) => {
    const r = await send('script.evaluate', { expression, target: { context }, awaitPromise: true, userActivation });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  const nav = async (context, url) => {
    if (!url.startsWith(EXT)) return send('browsingContext.navigate', { context, url, wait: 'complete' });
    await evalIn(context, `location.href = ${JSON.stringify(url)}; 1`);
    for (let i = 0; i < 50; i++) {
      await sleep(200);
      const r = await evalIn(context, 'location.href + "|" + document.readyState').catch(() => null);
      if (r === `${url}|complete`) return;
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
    return JSON.parse(r.result.value ?? 'null');
  };
  const state = () => inExt(async () => (await chrome.runtime.getBackgroundPage()).rsSession()?.state || null);
  const waitState = async (want, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end;) { const s = await state(); if (want(s)) return s; await sleep(250); }
    return state();
  };
  const latest = () => inExt(async () => {
    const { listRecordings } = await import('/lib/db.js');
    return (await listRecordings()).filter(r => r.state === 'done').sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  });
  const saveMedia = async (id, file) => {
    const b64 = await inExt(async id => {
      const { getMedia } = await import('/lib/db.js');
      const bytes = new Uint8Array(await (await getMedia(id)).arrayBuffer());
      let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    }, id);
    const f = path.join(out, file);
    fs.writeFileSync(f, Buffer.from(b64, 'base64'));
    return f;
  };

  for (let i = 0; i < 50 && !(await evalIn(extTab, 'typeof chrome !== "undefined" && document.readyState === "complete"').catch(() => false)); i++) await sleep(200);
  const caps = await inExt(async () => {
    const p = await import('/lib/platform.js');
    return { tab: p.CAN_TAB_CAPTURE, off: p.HAS_OFFSCREEN, mp4: p.CAN_MP4, webm: p.WEBM_TYPE };
  });
  check(!caps.tab && !caps.off, `platform: no tab capture, no offscreen (${JSON.stringify(caps)})`);
  await inExt(async () => chrome.storage.sync.set({ countdown: 0 }));

  let rec;
  if (withScreen) {
  // Screen recording through the recorder window (Firefox's own screen picker is skipped by the
  // test prefs). Asking for "tab" falls back to screen.
  await nav(page, `${base}/page.html`);
  const started = await inExt(async url => {
    // Without host access Firefox hides other tabs' URLs: the web page is the one that isn't ours.
    const tab = (await chrome.tabs.query({})).find(t => !t.url?.startsWith('moz-extension:'));
    return (await chrome.runtime.getBackgroundPage()).rsStart({ tabId: tab.id, mode: 'tab', mic: true, camera: false, audio: true });
  }, `${base}/page.html`);
  check(started?.ok, `screen: recorder window opened (${JSON.stringify(started)})`);
  const recWin = await findCtx(u => u.includes(`recorder.html?rid=${started?.rid}`));
  check(!!recWin, 'screen: recorder page found');
  for (let i = 0; i < 30 && (await evalIn(recWin, 'document.getElementById("go").disabled')); i++) await sleep(200);
  await evalIn(recWin, 'document.getElementById("go").click(); 1', true);
  const s1 = await waitState(s => s === 'recording');
  const err1 = await evalIn(recWin, 'document.getElementById("err").hidden ? "" : document.getElementById("err").textContent').catch(() => '');
  if (s1 !== 'recording') console.log('  recorder page:', JSON.stringify(await evalIn(recWin, 'document.body.innerText + " | go.disabled=" + document.getElementById("go").disabled').catch(e => String(e))));
  const screenOk = s1 === 'recording';
  if (!screenOk && s1 === 'preparing' && !err1) {
    // Firefox's screen-sharing prompt is browser UI that automation can't answer (fake devices
    // cover the camera and mic only): check screen recording by hand, see README.
    console.log('skip screen: Firefox\u2019s screen-sharing prompt can\u2019t be automated');
    await evalIn(recWin, 'document.getElementById("cancel").click(); 1', true).catch(() => {});
    await inExt(async () => (await chrome.runtime.getBackgroundPage()).rsControl('cancel'));
    await waitState(s => s === null, 5000);
  } else check(screenOk, `screen: recording (${s1}${err1 ? `, ${err1}` : ''})`);
  if (screenOk) {
  await sleep(3000);
  await inExt(async () => (await chrome.runtime.getBackgroundPage()).rsControl('stop'));
  await waitState(s => s === null, 20000);
  rec = await latest();
  check(rec?.source === 'screen' && rec.duration > 2.5, `screen: saved ${rec?.width}x${rec?.height}, ${rec?.duration?.toFixed(2)} s, ${rec?.mime}`);
  if (rec) {
    const f = await saveMedia(rec.id, 'firefox-screen.webm');
    const p = probe(f);
    check(p.video && !p.decodeErrors && Math.abs(p.duration - rec.duration) < 0.7 && p.audio, `screen: file plays (${p.video?.codec} ${p.video?.w}x${p.video?.h}, ${p.duration?.toFixed(2)} s, audio ${p.audio?.codec})`);
    frame(f, 1.5, path.join(out, 'firefox-screen.png'));
  }
  }

  } else console.log('skip screen: pass --screen to record a real window (Firefox has no fake screen)');

  // Camera-only recording (recorder tab).
  const cam = await inExt(async () => (await chrome.runtime.getBackgroundPage()).rsStart({ mode: 'camera', mic: true, camera: true }));
  check(cam?.ok, 'camera: recorder tab opened');
  const camTab = await findCtx(u => u.includes(`recorder.html?rid=${cam?.rid}`));
  for (let i = 0; i < 50 && camTab && (await evalIn(camTab, 'document.getElementById("go").disabled')); i++) await sleep(200);
  if (camTab) await evalIn(camTab, 'document.getElementById("go").click(); 1', true);
  const s2 = await waitState(s => s === 'recording');
  check(s2 === 'recording', `camera: recording (${s2})`);
  await sleep(2500);
  await inExt(async () => (await chrome.runtime.getBackgroundPage()).rsControl('stop'));
  await waitState(s => s === null, 20000);
  rec = await latest();
  check(rec?.source === 'camera', `camera: saved ${rec?.width}x${rec?.height}, ${rec?.duration?.toFixed(2)} s`);
  if (rec?.source === 'camera') {
    const f = await saveMedia(rec.id, 'firefox-camera.webm');
    const p = probe(f);
    check(p.video && p.audio && !p.decodeErrors, `camera: file plays (${p.duration?.toFixed(2)} s)`);
    frame(f, 1, path.join(out, 'firefox-camera.png'));
  }

  const editor = await findCtx(u => u.includes(`editor.html?id=${rec?.id}`), 8000);
  check(!!editor, `${rec?.source}: editor opened after stop`);

  // Editor exports (WebM, GIF, WAV, PNG), with trim + crop edits.
  if (editor) {
    for (let i = 0; i < 50 && !(await evalIn(editor, 'window.rs?.duration > 0').catch(() => false)); i++) await sleep(200);
    await evalIn(editor, `rs.setEdits({ ...rs.getEdits(), trim: { start: 0.5, end: rs.duration - 0.5 }, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }); 1`);
    for (const fmt of ['png', 'wav', 'gif', 'webm']) {
      const before = new Set(fs.readdirSync(downloads));
      await evalIn(editor, `rs.exportAs(${JSON.stringify(fmt)}); 1`, true);
      let file;
      for (let i = 0; i < 120 && !file; i++) {
        file = fs.readdirSync(downloads).find(f => !before.has(f) && f.endsWith(`.${fmt}`) && !f.endsWith('.part'));
        if (!file) await sleep(500);
      }
      if (!file) { check(false, `export ${fmt}: nothing downloaded`); continue; }
      await sleep(500);
      const dst = path.join(out, `firefox-export.${fmt}`);
      fs.copyFileSync(path.join(downloads, file), dst);
      if (fmt === 'png') check(fs.statSync(dst).size > 1000, `export png: ${file}`);
      else {
        const p = probe(dst);
        const okLen = Math.abs(p.duration - (rec.duration - 1)) < 0.8;
        check(okLen && (fmt === 'wav' ? p.audio : p.video), `export ${fmt}: ${file} ${p.video ? `${p.video.w}x${p.video.h} ` : ''}${p.duration?.toFixed(2)} s`);
      }
    }
  }

  // Extension pages: Firefox wording, no tab mode, screenshots for a look.
  const shot = async (name, url) => {
    await nav(extTab, url);
    await inExt(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true }));
    await sleep(800);
    const r = await send('browsingContext.captureScreenshot', { context: extTab }).catch(() => null);
    if (r?.data) fs.writeFileSync(path.join(out, `firefox-ui-${name}.png`), Buffer.from(r.data, 'base64'));
    return evalIn(extTab, 'document.body.innerText');
  };
  const popup = await shot('popup', `${EXT}/pages/popup.html`);
  check(!/This tab/.test(popup) && /Screen or window/.test(popup), 'popup: no "This tab" source, screen offered');
  const opts = await shot('options', `${EXT}/pages/options.html`);
  check(!/Chrome/.test(opts.replace(/chrome:\/\/\S+/g, '')), 'options: no “Chrome” wording');
  await shot('library', `${EXT}/pages/library.html`);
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
