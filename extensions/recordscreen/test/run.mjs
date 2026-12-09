// End-to-end tests with the extension as shipped (no extra permissions): the toolbar button is
// "clicked" through CDP, so tab recording gets the same one-time activeTab grant as a user.
//
//   node test/run.mjs                 all cases on local fixtures
//   node test/run.mjs --only=tab      one case
//   node test/run.mjs --web           tab recordings of real public sites (test/sites.json)
import fs from 'fs';
import path from 'path';
import { launch, serve, probe, meanVolume, frame, out, sleep, root } from './lib.mjs';

const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice(7);
const web = args.includes('--web');
const results = {};
const fail = [];
const check = (name, ok, detail) => { if (!ok) fail.push(`${name}: ${JSON.stringify(detail)}`); console.log(`${ok ? '✓' : '✗'} ${name}`, detail ?? ''); };
const { server, base } = await serve();

// Clicks a button of the in-page bar (a closed shadow root) by its position.
async function barButton(h, page, label) {
  return h.sw.evaluate(async ([u, label]) => {
    const [t] = await chrome.tabs.query({ url: u });
    const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, args: [label], func: label => window.__rsAgent?.click?.(label) });
    return r?.result;
  }, [page.url(), label]);
}
const agentDebug = (h, page) => h.sw.evaluate(async u => {
  const [t] = await chrome.tabs.query({ url: u });
  const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => window.__rsAgent?.debug() ?? null });
  return r?.result;
}, page.url());

async function startTab(h, page, { mic = false, until = 'recording' } = {}) {
  await h.clickAction(page);
  const popup = await h.popup(page);
  if (!mic && await popup.isChecked('#mic')) await popup.click('label:has(#mic)');
  await popup.click('#start');
  await h.waitState(s => s?.state === until, 20000).catch(async e => {
    throw new Error(`${e.message}; popup: ${popup.isClosed() ? 'closed' : (await popup.innerText('body')).replace(/\s+/g, ' ')}; sw errors: ${h.errors.join(' / ')}`);
  });
  return popup;
}

async function recordTab(h, page, { seconds = 4, pauseFor = 0, draw = false, stopVia = 'bar', mic = false } = {}) {
  const popup = await startTab(h, page, { mic });
  const t0 = Date.now();
  if (draw) {
    await barButton(h, page, 'pen');
    await page.mouse.move(300, 420); await page.mouse.down();
    for (let i = 0; i <= 20; i++) await page.mouse.move(300 + i * 25, 420 + Math.sin(i / 3) * 40);
    await page.mouse.up();
    await barButton(h, page, 'rect');
    await page.mouse.move(700, 150); await page.mouse.down(); await page.mouse.move(1000, 300, { steps: 5 }); await page.mouse.up();
    await barButton(h, page, 'rect'); // off again
  }
  if (pauseFor) {
    await sleep(1000);
    await barButton(h, page, 'pause');
    await h.waitState(s => s?.state === 'paused');
    await sleep(pauseFor * 1000);
    await barButton(h, page, 'pause');
    await h.waitState(s => s?.state === 'recording');
  }
  const left = seconds * 1000 + pauseFor * 1000 - (Date.now() - t0);
  if (left > 0) await sleep(left);
  const dbg = await agentDebug(h, page);
  if (stopVia === 'bar') await barButton(h, page, 'stop');
  else await h.sw.evaluate(() => globalThis.rsControl('stop'));
  const editor = await h.waitPage(u => u.includes('editor.html'), 20000);
  await editor.waitForFunction(() => window.rs?.duration > 0, null, { timeout: 20000 });
  return { editor, dbg, popupClosed: popup.isClosed() };
}

const CASES = {
  // Tab recording with tab audio, drawing, pause/resume, stop from the page bar.
  async tab() {
    // Unmuted (Playwright mutes by default, which silences tab capture); the test tone is quiet.
    const h = await launch({ unmute: true });
    const page = await h.ctx.newPage();
    await page.goto(`${base}/page.html`);
    console.log('tone', await page.evaluate(() => window.tone()));
    const { editor, dbg, popupClosed } = await recordTab(h, page, { seconds: 4, pauseFor: 2, draw: true });
    check('tab: page tools drew 2 shapes', dbg?.shapes === 2, dbg);
    check('tab: popup closed after start', popupClosed);
    const [rec] = await h.recordings();
    check('tab: recording saved', rec?.state === 'done' && rec.size > 10000 && rec.thumb, { size: rec?.size, thumb: rec?.thumb, mime: rec?.mime });
    check('tab: duration excludes the pause', Math.abs(rec.duration - 4) < 0.8, rec.duration);
    const f = await h.saveMedia(editor, rec.id, 'tab.mp4');
    const p = probe(f);
    results.tab = { rec: { ...rec, thumb: undefined }, probe: p };
    check('tab: file decodes', p.video && !p.decodeErrors, p);
    check('tab: file duration', Math.abs(p.duration - rec.duration) < 0.6, [p.duration, rec.duration]);
    check('tab: video size = tab size', p.video.w === 1280 && p.video.h === 800, p.video);
    const vol = meanVolume(f);
    check('tab: tab audio recorded', p.audio && vol > -60, { audio: p.audio, vol });
    frame(f, 2.5, path.join(out, 'tab-frame.png'));
    check('tab: page tools removed after stop', (await agentDebug(h, page)) === null);
    check('tab: badge cleared', (await h.sw.evaluate(() => chrome.action.getBadgeText({}))) === '');
    await editor.screenshot({ path: path.join(out, 'tab-editor.png') });
    check('tab: no errors', !h.errors.length, h.errors);
    await h.ctx.close();
  },

  // Editor: edits + every export format, checked with ffprobe.
  async export() {
    const h = await launch({ unmute: true });
    const page = await h.ctx.newPage();
    await page.goto(`${base}/page.html`);
    console.log('tone', await page.evaluate(() => window.tone()));
    const { editor } = await recordTab(h, page, { seconds: 6, stopVia: 'api' });
    const D = await editor.evaluate(() => window.rs.duration);
    const edits = {
      trim: { start: 0.5, end: D - 0.5 }, cuts: [{ start: 2, end: 3 }], crop: { x: 0, y: 0, w: 0.5, h: 0.5 },
      texts: [{ id: 't1', start: 0, end: D, x: 0.03, y: 0.3, text: 'Hello RecordScreen', size: 0.05, color: '#ffffff', bg: 'rgba(0,0,0,.6)' }],
      blurs: [{ id: 'b1', start: 0, end: D, x: 0.02, y: 0.05, w: 0.3, h: 0.08 }],
    };
    await editor.evaluate(e => window.rs.setEdits(e), edits);
    const expectDur = D - 1 - 1;
    await editor.waitForTimeout(400);
    await editor.screenshot({ path: path.join(out, 'export-editor.png') });
    const dl = h.downloads;
    for (const f of fs.readdirSync(dl)) fs.rmSync(path.join(dl, f), { force: true });
    const got = {};
    // Playwright stores downloads under GUID names; record the names the extension asked for.
    await editor.evaluate(() => { const orig = chrome.downloads.download.bind(chrome.downloads); window.names = []; chrome.downloads.download = o => { window.names.push(o.filename); return orig(o); }; });
    for (const fmt of ['png', 'wav', 'gif', 'webm', 'mp4']) {
      const before = new Set(fs.readdirSync(dl));
      const t0 = Date.now();
      await editor.evaluate(f => window.rs.exportAs(f), fmt);
      // the download lands in the folder (Chrome names it by GUID with Playwright's download handling)
      let file;
      for (let i = 0; i < 100 && !file; i++) { await sleep(200); file = fs.readdirSync(dl).find(x => !before.has(x) && !x.endsWith('.crdownload')); }
      const dst = path.join(out, `export.${fmt}`);
      if (file) fs.copyFileSync(path.join(dl, file), dst);
      got[fmt] = { file: !!file, secs: (Date.now() - t0) / 1000 };
    }
    const dls = await h.sw.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'] }));
    const names = await editor.evaluate(() => window.names);
    check('export: 5 downloads complete', dls.length === 5 && dls.every(d => d.state === 'complete'), dls.map(d => d.state));
    check('export: named by the template', names.length === 5 && names.every(n => /^recording-\d{4}-\d\d-\d\d-\d\d\.\d\d\.\d\d\.(png|wav|gif|webm|mp4)$/.test(n)), names);
    for (const fmt of ['mp4', 'webm']) {
      const p = probe(path.join(out, `export.${fmt}`));
      results[`export-${fmt}`] = p;
      check(`export ${fmt}: decodes`, p.video && !p.decodeErrors, p);
      check(`export ${fmt}: trimmed + cut duration`, Math.abs(p.duration - expectDur) < 0.6, [p.duration, expectDur]);
      check(`export ${fmt}: cropped size`, p.video.w === 640 && p.video.h === 400, p.video);
      check(`export ${fmt}: has audio`, !!p.audio && meanVolume(path.join(out, `export.${fmt}`)) > -45);
      frame(path.join(out, `export.${fmt}`), 1, path.join(out, `export-${fmt}-frame.png`));
    }
    const g = probe(path.join(out, 'export.gif'));
    check('export gif: decodes', g.video?.codec === 'gif' && !g.decodeErrors, g);
    check('export gif: size + length', g.video.w === 640 && g.video.h === 400 && Math.abs(g.duration - expectDur) < 0.5, g);
    frame(path.join(out, 'export.gif'), 1, path.join(out, 'export-gif-frame.png'));
    const w = probe(path.join(out, 'export.wav'));
    check('export wav: duration', w.audio && Math.abs(w.duration - expectDur) < 0.2, w);
    const png = probe(path.join(out, 'export.png'));
    check('export png: cropped size', png.video?.w === 640 && png.video?.h === 400, png.video);
    results.exportTimes = got;
    console.log('export times', got);
    check('export: no errors', !h.errors.length, h.errors);
    await h.ctx.close();
  },

  // Screen recording with microphone and camera composited (fake devices; the share picker
  // auto-picks the whole screen). Goes through the real permission page.
  async screen() {
    const h = await launch({ fakeDevices: true });
    const page = await h.ctx.newPage();
    await page.goto(`${base}/page.html`);
    await h.clickAction(page);
    const popup = await h.popup(page);
    await popup.click('[data-src="screen"]');
    if (!await popup.isChecked('#mic')) await popup.click('label:has(#mic)');
    if (!await popup.isChecked('#camera')) await popup.click('label:has(#camera)');
    await popup.click('#start');
    // Chrome can't ask for the microphone from the popup: the permission page opens, asks,
    // and starts the recording.
    // (With Chrome's fake-UI flag the microphone already counts as allowed; see the 'permission' case.)
    await h.waitState(s => s?.state === 'recording', 20000);
    await sleep(3500);
    await h.sw.evaluate(() => globalThis.rsControl('stop'));
    const editor = await h.waitPage(u => u.includes('editor.html'), 20000);
    await editor.waitForFunction(() => window.rs?.duration > 0, null, { timeout: 20000 });
    const [rec] = await h.recordings();
    const f = await h.saveMedia(editor, rec.id, 'screen.mp4');
    const p = probe(f);
    results.screen = { rec: { ...rec, thumb: undefined }, probe: p };
    check('screen: saved and decodes', rec.source === 'screen' && p.video && !p.decodeErrors, p);
    check('screen: mic audio present', !!p.audio && meanVolume(f) > -50, { audio: p.audio, vol: meanVolume(f) });
    frame(f, 2, path.join(out, 'screen-frame.png'));
    check('screen: no errors', !h.errors.length, h.errors);
    await h.ctx.close();
  },

  // Camera-only recording in the recorder tab.
  async camera() {
    const h = await launch({ fakeDevices: true });
    const page = await h.ctx.newPage();
    await page.goto(`${base}/page.html`);
    await h.sw.evaluate(async () => { const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return globalThis.rsStart({ mode: 'camera', tabId: t.id, mic: true }); });
    const rp = await h.waitPage(u => u.includes('recorder.html'));
    rp.on('pageerror', e => h.errors.push(`recorder: ${e.message}`));
    await rp.waitForSelector('#go:not([disabled])', { timeout: 10000 });
    await rp.screenshot({ path: path.join(out, 'camera-ready.png') });
    await rp.click('#go');
    await h.waitState(s => s?.state === 'recording', 15000);
    await sleep(3000);
    await rp.screenshot({ path: path.join(out, 'camera-recording.png') });
    await rp.click('#stop');
    await rp.waitForURL(/editor\.html/, { timeout: 15000 });
    await rp.waitForFunction(() => window.rs?.duration > 0, null, { timeout: 15000 });
    const [rec] = await h.recordings();
    const p = probe(await h.saveMedia(rp, rec.id, 'camera.mp4'));
    results.camera = { rec: { ...rec, thumb: undefined }, probe: p };
    check('camera: saved', rec.source === 'camera' && p.video && p.audio && !p.decodeErrors, p);
    check('camera: duration', Math.abs(rec.duration - 3) < 0.8, rec.duration);
    check('camera: no errors', !h.errors.length, h.errors);
    await h.ctx.close();
  },

  // Cancel from the popup; cancel during the countdown; the keyboard-shortcut path.
  async cancel() {
    const h = await launch();
    const page = await h.ctx.newPage();
    await page.goto(`${base}/page.html`);
    let popup = await startTab(h, page, { until: 'countdown' });
    await h.sw.evaluate(() => globalThis.rsControl('cancel'));
    await sleep(600);
    check('cancel: during countdown leaves nothing', (await h.recordings()).length === 0 && (await h.session()) === null && (await agentDebug(h, page)) === null);
    await h.clickAction(page);
    popup = await h.popup(page);
    await popup.click('#start');
    await h.waitState(s => s?.state === 'recording', 15000);
    await sleep(1500);
    popup = await h.popup(page);
    check('cancel: popup shows the recording view', await popup.isVisible('#busy'));
    popup.on('dialog', d => d.accept());
    await popup.click('#cancel');
    await sleep(800);
    check('cancel: discarded', (await h.recordings()).length === 0 && (await h.session()) === null, await h.recordings());
    const chunks = await h.sw.evaluate(() => new Promise(r => { const q = indexedDB.open('recordscreen'); q.onsuccess = () => { const t = q.result.transaction('chunks').objectStore('chunks').count(); t.onsuccess = () => r(t.result); }; }));
    check('cancel: no chunks left', chunks === 0, chunks);
    await h.ctx.close();
  },

  // A recording interrupted by closing the browser is recovered on the next start.
  async recover() {
    const prof = path.join(root, `.profile-recover-${Date.now()}`);
    let h = await launch({ profile: prof });
    const page = await h.ctx.newPage();
    await page.goto(`${base}/page.html`);
    await startTab(h, page);
    await sleep(3500);
    // The browser crashes mid-recording (killed, so nothing gets to save).
    (await import('child_process')).spawnSync('pkill', ['-9', '-f', prof]);
    await sleep(1000);
    h = await launch({ profile: prof });
    let recs = [];
    for (let i = 0; i < 40 && !recs.some(r => r.recovered); i++) { await sleep(250); recs = await h.recordings(); }
    check('recover: recording recovered', recs.length === 1 && recs[0].recovered && recs[0].size > 5000, recs.map(r => ({ ...r, url: undefined })));
    const lib = await h.ctx.newPage(); await lib.goto(h.url('library.html')); await lib.waitForTimeout(500);
    await lib.click('.cap');
    await lib.waitForFunction(() => window.rs?.duration > 0, null, { timeout: 15000 });
    const d = await lib.evaluate(() => window.rs.duration);
    check('recover: playable in the editor', d > 2, d);
    await h.ctx.close();
    fs.rmSync(prof, { recursive: true, force: true });
  },

  // Chrome can't ask for the microphone in the popup or offscreen document: the permission
  // page asks, then starts the recording that was waiting for it.
  async permission() {
    const h = await launch({ fakeDevices: true });
    const page = await h.ctx.newPage();
    await page.goto(`${base}/page.html`);
    await h.clickAction(page);
    const tabId = await h.sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
    await h.sw.evaluate(t => chrome.storage.session.set({ pendingStart: { mode: 'screen', tabId: t, mic: true, camera: true } }), tabId);
    const perm = await h.ctx.newPage();
    await perm.goto(h.url('permission.html?need=microphone,camera'));
    await perm.screenshot({ path: path.join(out, 'permission.png') }).catch(() => {});
    await h.waitState(s => s?.state === 'recording', 20000);
    check('permission: page closed itself', perm.isClosed());
    await sleep(1500);
    await h.sw.evaluate(() => globalThis.rsControl('stop'));
    await h.waitPage(u => u.includes('editor.html'), 20000);
    const [rec] = await h.recordings();
    check('permission: recording made after granting', rec?.source === 'screen' && rec.size > 1000, rec);
    await h.ctx.close();
  },

  // Join two recordings from the library.
  async join() {
    const h = await launch();
    const page = await h.ctx.newPage();
    await page.goto(`${base}/page.html`);
    let r = await recordTab(h, page, { seconds: 2, stopVia: 'api' }); await r.editor.close();
    r = await recordTab(h, page, { seconds: 3, stopVia: 'api' }); await r.editor.close();
    const lib = await h.ctx.newPage(); await lib.goto(h.url('library.html')); await lib.waitForTimeout(500);
    const cards = lib.locator('.cap .check');
    await cards.nth(1).click({ force: true }); await cards.nth(0).click({ force: true });
    await lib.screenshot({ path: path.join(out, 'library-select.png') });
    await lib.click('#join');
    await lib.waitForURL(/editor\.html/, { timeout: 30000 });
    await lib.waitForFunction(() => window.rs?.duration > 0, null, { timeout: 15000 });
    const recs = await h.recordings();
    const joined = recs.find(x => x.title.startsWith('Joined'));
    check('join: joined recording ≈ 5 s', joined && Math.abs(joined.duration - 5) < 1, joined?.duration);
    const p = probe(await h.saveMedia(lib, joined.id, 'joined.mp4'));
    check('join: decodes', p.video && !p.decodeErrors && Math.abs(p.duration - 5) < 1, p);
    await h.ctx.close();
  },
};

async function webCase() {
  const sites = JSON.parse(fs.readFileSync(path.join(root, 'sites.json'), 'utf8'));
  results.web = [];
  for (const url of sites) {
    const h = await launch();
    const page = await h.ctx.newPage();
    const name = new URL(url).hostname.replace(/^www\./, '').replace(/\W+/g, '-');
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2500);
      const { editor, dbg } = await recordTab(h, page, { seconds: 4, draw: true, stopVia: 'bar' });
      const [rec] = await h.recordings();
      const f = await h.saveMedia(editor, rec.id, `web-${name}.mp4`);
      const p = probe(f);
      frame(f, 2.5, path.join(out, `web-${name}.png`));
      const ok = p.video && !p.decodeErrors && Math.abs(p.duration - rec.duration) < 0.7 && dbg?.shapes === 2;
      results.web.push({ url, ok, duration: rec.duration, size: rec.size, shapes: dbg?.shapes, probe: p });
      check(`web ${name}`, ok, { d: rec.duration, shapes: dbg?.shapes, w: p.video?.w, h: p.video?.h });
    } catch (e) { check(`web ${name}`, false, String(e.message).slice(0, 200)); }
    await h.ctx.close();
  }
}

const t0 = Date.now();
if (web) await webCase();
else for (const [name, fn] of Object.entries(CASES)) {
  if (only && !only.split(',').includes(name)) continue;
  console.log(`\n— ${name}`);
  try { await fn(); } catch (e) { check(`${name} crashed`, false, e.stack?.split('\n').slice(0, 4).join(' | ')); }
}
server.close();
for (const d of fs.readdirSync(root)) if (d.startsWith('.profile-')) fs.rmSync(path.join(root, d), { recursive: true, force: true });
fs.writeFileSync(path.join(out, web ? 'results-web.json' : 'results.json'), JSON.stringify({ results, fail, secs: (Date.now() - t0) / 1000 }, null, 2));
console.log(`\n${fail.length ? `${fail.length} FAILED` : 'all passed'} in ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(fail.length ? 1 : 0);
