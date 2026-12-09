// Firefox end-to-end test of the Gemma engine: builds dist/firefox, installs it into a real
// (headless) Firefox through WebDriver BiDi, downloads Gemma 4 E2B once into a cached profile
// (test/.profile-ff-model/, kept between runs so the ~3 GB download happens only once), then
// runs the writing and translation features through the background's globalThis.rwAI and
// prints the answers with timings.
//
//   node test/firefox.mjs [--headless] [--firefox=/path/to/firefox] [--fresh] [--idle=SECONDS]
//
//   --fresh        delete the cached profile first (downloads the model again)
//   --idle=N       afterwards, leave the extension idle for N seconds and check whether the
//                  model is still in memory (keep-alive) or reloads (default 0 = skip)
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, GECKO_ID } from '../scripts/build.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
// Headless Firefox has no WebGPU adapter (navigator.gpu exists, requestAdapter() → null), and
// Gemma needs WebGPU, so this test opens a real (background) Firefox window unless --headless.
const headed = !args.includes('--headless');
const firefoxBin = args.find(a => a.startsWith('--firefox='))?.slice(10) || '/Applications/Firefox.app/Contents/MacOS/firefox';
const idleSecs = +(args.find(a => a.startsWith('--idle='))?.slice(7) || 0);
const out = path.join(root, 'out');
const UUID = '5b0a3c2e-8d7f-4e61-9c1a-6f2e4d8b7a10';
const EXT = `moz-extension://${UUID}`;
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);

// The extension as shipped for Firefox, plus a blank page the test drives (BiDi can't open
// moz-extension:// URLs itself, so the background opens it on startup).
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
fs.writeFileSync(path.join(ext, 'test.html'), '<!doctype html><meta charset="utf-8"><title>ReWord test</title><body>test</body>');
fs.appendFileSync(path.join(ext, 'background.js'), "\nif (!globalThis.__rwTestOpened) { globalThis.__rwTestOpened = 1; chrome.tabs.query({ url: chrome.runtime.getURL('test.html') }).then(t => t.length || chrome.tabs.create({ url: 'test.html', active: false })); }\n");
fs.mkdirSync(out, { recursive: true });

// Cached profile: fixed extension UUID (its IndexedDB, where the model lives, belongs to that
// origin) and keep the add-on's storage when the temporary install goes away at exit.
const profile = path.join(root, '.profile-ff-model');
if (args.includes('--fresh')) fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(profile, { recursive: true });
// A run that was killed leaves markers that make Firefox restart itself on the next start
// (losing the remote-debugging port); clear them.
for (const f of ['.parentlock', 'parent.lock', '.startup-incomplete', 'compatibility.ini']) fs.rmSync(path.join(profile, f), { force: true });
const prefs = {
  'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }),
  'extensions.webextensions.keepStorageOnUninstall': true,
  'extensions.webextensions.keepUuidOnUninstall': true,
  'browser.shell.checkDefaultBrowser': false,
  'toolkit.startup.max_resumed_crashes': -1,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

// Firefox + BiDi connection
const port = 9300 + Math.floor(Math.random() * 500);
const ff = spawn(firefoxBin, ['-profile', profile, '-no-remote', `--remote-debugging-port=${port}`, ...(headed ? [] : ['-headless']), 'about:blank'], {
  stdio: ['ignore', 'ignore', 'pipe'],
  env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
});
let stderr = '';
ff.stderr.on('data', d => { stderr += d; if (stderr.length > 200000) stderr = stderr.slice(-100000); });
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
const results = {};

try {
  await send('session.new', { capabilities: {} });
  const { extension } = await send('webExtension.install', { extensionData: { type: 'path', path: ext } });
  check(extension === GECKO_ID, `installed ${extension}`);

  let extTab;
  for (let i = 0; i < 100 && !extTab; i++) {
    const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
    extTab = contexts.find(c => c.url.startsWith(EXT))?.context;
    if (!extTab) await sleep(200);
  }
  if (!extTab) throw new Error('extension page did not open');
  // wait until the page has loaded (its extension APIs exist)
  for (let i = 0; i < 100; i++) {
    const r = await send('script.evaluate', { expression: 'typeof chrome !== "undefined" && !!chrome.runtime && document.readyState === "complete"', target: { context: extTab }, awaitPromise: false }).catch(() => null);
    if (r?.result?.value === true) break;
    await sleep(200);
  }

  // Runs `fn` (async, as source text) in the extension page with the background window as
  // `bg` (waking the event page if Firefox suspended it) and returns its JSON result.
  const inBg = async (fn, ...a) => {
    const r = await send('script.callFunction', {
      functionDeclaration: `async (...a) => { const bg = await chrome.runtime.getBackgroundPage(); return JSON.stringify(await (${fn})(bg, ...a.map(x => JSON.parse(x)))); }`,
      arguments: a.map(v => ({ type: 'string', value: JSON.stringify(v) })),
      target: { context: extTab }, awaitPromise: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value ?? 'null');
  };

  const env = await inBg(async bg => ({
    gpu: !!bg.navigator.gpu,
    adapter: await bg.navigator.gpu?.requestAdapter().then(a => a && { f16: a.features.has('shader-f16'), info: a.info?.vendor + ' ' + (a.info?.architecture || ''), maxBuffer: a.limits.maxBufferSize, maxStorage: a.limits.maxStorageBufferBindingSize }).catch(e => String(e)),
    coi: bg.crossOriginIsolated,
    ua: bg.navigator.userAgent,
  }));
  log('background:', JSON.stringify(env));
  results.env = env;
  if (args.includes('--probe')) {
    const r = await send('script.callFunction', { functionDeclaration: 'async () => JSON.stringify(await navigator.gpu?.requestAdapter().then(a => a && a.info?.vendor + " f16=" + a.features.has("shader-f16")))', target: { context: extTab }, awaitPromise: true });
    log('extension page adapter:', r.result?.value);
    const rt = await inBg(async bg => {
      const a = await bg.navigator.gpu.requestAdapter(); const d = await a.requestDevice();
      const src = d.createBuffer({ size: 1 << 20, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
      const times = [];
      for (let i = 0; i < 10; i++) {
        const dst = d.createBuffer({ size: 1 << 20, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const t = performance.now();
        const e = d.createCommandEncoder(); e.copyBufferToBuffer(src, 0, dst, 0, 1 << 20); d.queue.submit([e.finish()]);
        await dst.mapAsync(GPUMapMode.READ); dst.unmap(); dst.destroy();
        times.push(Math.round(performance.now() - t));
      }
      const t2 = performance.now(); for (let i = 0; i < 10; i++) await d.queue.onSubmittedWorkDone();
      const tricks = {};
      const tiny = d.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST });
      for (const [name, poke] of Object.entries({
        emptySubmit: () => d.queue.submit([d.createCommandEncoder().finish()]),
        writeBuffer: () => d.queue.writeBuffer(tiny, 0, new Uint8Array(16)),
        createBuffer: () => d.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST }).destroy(),
        msgChannel: null,
      })) {
        const ts = [];
        for (let i = 0; i < 5; i++) {
          const dst = d.createBuffer({ size: 1 << 20, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
          const t = performance.now();
          const e = d.createCommandEncoder(); e.copyBufferToBuffer(src, 0, dst, 0, 1 << 20); d.queue.submit([e.finish()]);
          let done = false; const p = dst.mapAsync(GPUMapMode.READ).then(() => { done = true; });
          if (poke) while (!done) { poke(); await new Promise(r => setTimeout(r, 1)); }
          await p; dst.unmap(); dst.destroy();
          ts.push(Math.round(performance.now() - t));
        }
        tricks[name] = ts;
      }
      return { tricks, mapReadMs: times, onSubmittedWorkDoneMs: Math.round((performance.now() - t2) / 10) };
    });
    log('readback latency (event page):', JSON.stringify(rt));
    const fg = await send('script.callFunction', { functionDeclaration: `async () => {
      await chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true });
      await new Promise(r => setTimeout(r, 500));
      const a = await navigator.gpu.requestAdapter(); const d = await a.requestDevice();
      const src = d.createBuffer({ size: 1 << 20, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
      const times = [];
      for (let i = 0; i < 10; i++) {
        const dst = d.createBuffer({ size: 1 << 20, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const t = performance.now();
        const e = d.createCommandEncoder(); e.copyBufferToBuffer(src, 0, dst, 0, 1 << 20); d.queue.submit([e.finish()]);
        await dst.mapAsync(GPUMapMode.READ); dst.unmap(); dst.destroy();
        times.push(Math.round(performance.now() - t));
      }
      return JSON.stringify({ visible: document.visibilityState, times });
    }`, target: { context: extTab }, awaitPromise: true });
    log('readback latency (visible tab):', fg.result?.value);
    throw new Error('probe only');
  }

  let st = await inBg(async bg => bg.rwAI.status());
  log('status:', JSON.stringify(st));
  check(['downloadable', 'ready', 'error'].includes(st.state), `status before prepare: ${st.state}${st.size ? ` (${st.size})` : ''}`);

  // ---- download (once) + load
  if (st.state !== 'ready') {
    const tDl = Date.now();
    await inBg(async bg => { bg.rwAI.prepare().catch(e => { bg.__prepErr = String(e?.message || e); }); return true; });
    let lastLog = 0;
    for (;;) {
      await sleep(2000);
      st = await inBg(async bg => ({ ...(await bg.rwAI.status()), err: bg.__prepErr }));
      if (Date.now() - lastLog > 15000) { lastLog = Date.now(); log('  ', st.state, st.progress != null ? `${(st.progress * 100).toFixed(1)}%` : '', st.err || st.message || ''); }
      if (st.state === 'ready' || st.state === 'error' || st.state === 'unavailable' || st.err) break;
    }
    results.downloadAndLoadSec = (Date.now() - tDl) / 1000;
    log('download + load:', results.downloadAndLoadSec, 's', JSON.stringify(st));
    check(st.state === 'ready', `model ready after prepare (${st.err || st.message || 'ok'})`);
    if (st.state !== 'ready') throw new Error('model not ready');
  } else if (st.loaded === false) {
    // Downloaded earlier: measure the cold load from IndexedDB.
    const r = await inBg(async bg => { const t = performance.now(); await bg.rwAI.prepare(); const e = await bg.rwAI.engine(); return { ms: Math.round(performance.now() - t), stats: e.stats }; });
    results.coldLoadMs = r.ms;
    log('cold load from cache:', r.ms, 'ms', JSON.stringify(r.stats));
  }
  const eng = await inBg(async bg => (await bg.rwAI.engine()).stats);
  log('engine:', JSON.stringify(eng));
  results.engine = eng;

  // ---- features
  // Calls rwAI[op](...args) in the background and times it.
  const call = async (name, fn, ...a) => {
    const r = await inBg(async (bg, src, ...a) => {
      const ai = bg.rwAI;
      const t = performance.now();
      let value, error;
      try { value = await ai[src.op](...src.args); } catch (e) { error = String(e?.message || e); }
      return { ms: Math.round(performance.now() - t), value, error, last: (await ai.engine()).stats.last };
    }, fn, ...a);
    results[name] = r;
    log(`${name}: ${r.ms} ms ${r.last ? `(last call: in ${r.last.inputTokens} tok, out ${r.last.outputTokens} tok, prefill ${r.last.prefillMs} ms, ${r.last.tokPerSec} tok/s)` : ''}`);
    console.log('       ', r.error ? `ERROR ${r.error} — raw model answer: ${JSON.stringify(r.last?.raw)}` : JSON.stringify(r.value));
    return r;
  };

  if (args.includes('--perf')) {
    for (const text of ['the meeting are on monday and everyone need to bring they laptops', 'I has went to the libary yesterday but it were closed.']) {
      const r = await inBg(async (bg, text) => {
        const e = await bg.rwAI.engine();
        for (const v of Object.values(e.stats.sessions || {})) { v.runs = 0; v.ms = 0; }
        const t = performance.now();
        const out = await e.generate({ system: 'Correct the text. Reply with only the corrected text.', prompt: text });
        return { ms: Math.round(performance.now() - t), out, last: e.stats.last, sessions: e.stats.sessions };
      }, text);
      log('perf:', JSON.stringify(r));
    }
    throw new Error('perf only');
  }
  const warm = await call('warmup', { op: 'detect', args: ['Bonjour tout le monde'] });
  check(warm.value === 'fr', `detect('Bonjour tout le monde') → ${warm.value}`);
  const c = await call('check', { op: 'check', args: ['I has went to the libary yesterday but it were closed.'] });
  const fixes = (c.value?.suggestions || []).map(s => `${s.original}→${s.replacement}`);
  check(fixes.length >= 2, `check found ${fixes.length} fixes: ${fixes.join(', ')}`);
  const rw = await call('rewrite', { op: 'rewrite', args: ['hey, can u send me the report by tomorrow? thx', { style: 'formal' }] });
  check(typeof rw.value === 'string' && rw.value.length > 10 && !/thx/.test(rw.value), 'rewrite formal');
  const tr = await call('translate', { op: 'translate', args: [['Hello, how are you?', 'The weather is nice today.'], { from: 'en', to: 'pt' }] });
  check(tr.value?.translations?.length === 2 && tr.value.translations.every(Boolean), 'translate en→pt (2 items)');
  const tn = await call('tone', { op: 'tone', args: ['I am extremely disappointed. This is the third time my order has arrived late and nobody has answered my emails.'] });
  check(tn.value?.tones?.length > 0, `tone: ${tn.value?.tones}`);
  const df = await call('define', { op: 'define', args: ['bank', { sentence: 'We sat on the river bank.' }] });
  check(df.value?.definition?.length > 5 && /river|land|side|slope|edge|ground/i.test(df.value.definition), 'define bank (river sense)');
  const dt = await call('detect', { op: 'detect', args: ['Bonjour tout le monde'] });
  check(dt.value === 'fr', `detect → ${dt.value}`);
  const dt2 = await call('detect-long', { op: 'detect', args: ['Ontem fomos à praia e depois jantámos num restaurante perto do porto, foi um dia muito agradável.'] });
  check(dt2.value === 'pt', `detect (long, CLD) → ${dt2.value}`);

  // Streaming + cancel through the background's "stream" port, as the content scripts use it.
  const streamed = await inBg(async () => new Promise(res => {
    const p = chrome.runtime.connect({ name: 'stream' });
    const chunks = []; const t = performance.now();
    p.onMessage.addListener(m => {
      if (m.chunk) chunks.push(m.chunk);
      if (m.done || m.error) { p.disconnect(); res({ ms: Math.round(performance.now() - t), chunks: chunks.length, firstChunkMs: null, result: m.result, error: m.error }); }
    });
    p.postMessage({ op: 'write', args: { instruction: 'Write a two-sentence thank-you note to a colleague who helped me move house.' } });
  }));
  log(`stream write: ${streamed.ms} ms, ${streamed.chunks} chunks`); console.log('       ', JSON.stringify(streamed.result || streamed.error));
  check(streamed.chunks > 2 && streamed.result?.length > 20, 'streaming over the port');
  const cancelled = await inBg(async () => new Promise(res => {
    const p = chrome.runtime.connect({ name: 'stream' });
    let n = 0; const t = performance.now();
    p.onMessage.addListener(m => { if (m.chunk && ++n === 3) { p.disconnect(); res({ ms: Math.round(performance.now() - t) }); } });
    p.postMessage({ op: 'write', args: { instruction: 'Write a 500-word essay about the history of bread.' } });
  }));
  // after disconnecting, the next request must start quickly (generation was interrupted)
  const after = await call('after-cancel', { op: 'detect', args: ['Guten Morgen, wie geht es dir heute?'] });
  check(after.ms < 8000, `cancel: disconnected after ${cancelled.ms} ms, next request took ${after.ms} ms`);

  // ---- keep-alive: idle, then check whether the model is still in memory
  if (idleSecs) {
    await inBg(async bg => { bg.__marker = 'alive'; return true; });
    log(`idle for ${idleSecs}s…`);
    await sleep(idleSecs * 1000);
    const s = await inBg(async bg => ({ marker: bg.__marker || null, status: await bg.rwAI.status() }));
    log('after idle:', JSON.stringify(s));
    results.afterIdle = s;
    const r = await call('after-idle', { op: 'rewrite', args: ['the meeting are on monday', { style: 'fix' }] });
    log('first request after idle took', r.ms, 'ms');
    check(s.marker === 'alive' && s.status.state === 'ready' && s.status.loaded !== false, 'keep-alive: model still in memory after idling');
    // Without keep-alive (warm time shortened to 5 s), Firefox suspends the event page
    // (~30 s idle); the next request wakes it and reloads the model from IndexedDB.
    await inBg(async bg => { bg.rwKeepWarmMs = 5000; bg.__marker = 'alive'; return true; });
    log(`idle for ${idleSecs}s with keep-warm 5 s…`);
    await sleep(idleSecs * 1000);
    const s2 = await inBg(async bg => ({ marker: bg.__marker || null, status: await bg.rwAI.status() }));
    log('after idle:', JSON.stringify(s2));
    check(!s2.marker, 'without keep-alive Firefox suspended the event page');
    const r2 = await call('after-suspend', { op: 'rewrite', args: ['the meeting are on monday', { style: 'fix' }] });
    results.reloadAfterSuspendMs = r2.ms;
    log('first request after suspension (cold load + answer) took', r2.ms, 'ms');
  }

  // ---- popup (if the UI exists yet): open and screenshot it
  if (fs.existsSync(path.join(ext, 'pages/popup.html'))) {
    await send('script.evaluate', { expression: `location.href = ${JSON.stringify(`${EXT}/pages/popup.html`)}`, target: { context: extTab }, awaitPromise: false });
    await sleep(2500);
    const png = await send('script.callFunction', {
      functionDeclaration: 'async () => { await chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true }); await new Promise(r => setTimeout(r, 800)); return chrome.tabs.captureVisibleTab(); }',
      target: { context: extTab }, awaitPromise: true,
    }).catch(e => ({ error: e.message }));
    if (png?.result?.value) {
      fs.writeFileSync(path.join(out, 'firefox-popup.png'), Buffer.from(png.result.value.split(',')[1], 'base64'));
      const txt = await send('script.evaluate', { expression: 'document.body.innerText', target: { context: extTab }, awaitPromise: false });
      log('popup text:', JSON.stringify(txt.result.value).slice(0, 300));
    } else log('popup screenshot failed', JSON.stringify(png).slice(0, 200));
  }
} catch (e) {
  failures++;
  console.error(e);
} finally {
  fs.writeFileSync(path.join(out, 'firefox-gemma.json'), JSON.stringify(results, null, 2));
  try { await send('browser.close'); } catch { /* already gone */ }
  ws?.close();
  ff.kill();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall Firefox checks passed');
process.exit(failures ? 1 : 0);
