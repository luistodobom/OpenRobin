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
    // The preview shows the whole frame, whatever the window's shape.
    const fits = [];
    for (const [width, height] of [[1280, 800], [1470, 840], [1700, 600], [900, 1000]]) {
      await editor.setViewportSize({ width, height }); await sleep(250);
      fits.push(await editor.evaluate(() => {
        const r = id => document.getElementById(id).getBoundingClientRect(), s = r('stage'), v = r('view'), o = r('overlay'), c = document.getElementById('view');
        return { inside: v.top >= s.top - 1 && v.bottom <= s.bottom + 1 && v.left >= s.left - 1 && v.right <= s.right + 1, shape: Math.abs(v.width / v.height - c.width / c.height) < 0.02,
          fills: Math.abs(v.width - s.width) < 2 || Math.abs(v.height - s.height) < 2, overlay: Math.abs(o.top - v.top) < 2 && Math.abs(o.height - v.height) < 2, stage: [s.width, s.height], view: [v.width, v.height] };
      }));
      if (width === 1470) await editor.screenshot({ path: path.join(out, 'screen-editor.png') });
    }
    check('screen: the editor shows the whole frame', fits.every(x => x.inside && x.shape && x.fills && x.overlay), fits);
    const f = await h.saveMedia(editor, rec.id, 'screen.mp4');
    const p = probe(f);
    results.screen = { rec: { ...rec, thumb: undefined }, probe: p };
    check('screen: saved and decodes', rec.source === 'screen' && p.video && !p.decodeErrors, p);
    check('screen: mic audio present', !!p.audio && meanVolume(f) > -50, { audio: p.audio, vol: meanVolume(f) });
    frame(f, 2, path.join(out, 'screen-frame.png'));
    check('screen: no errors', !h.errors.length, h.errors);
    await h.ctx.close();
  },

  // Teleprompter: pause/resume, and staying out of whole-screen recordings. The desktop is
  // simulated (a canvas that shows the real teleprompter window's position, 80 ms late, as
  // solid red), so no real screen is recorded.
  async prompter() {
    const h = await launch({ flags: ['--screen-info={1600x1000}'], viewport: null });
    await h.sw.evaluate(() => chrome.storage.local.set({ prompterScript: Array.from({ length: 60 }, (_, i) => `Line ${i} of the script that I am reading out loud.`).join('\n') }));
    const opened = h.ctx.waitForEvent('page');
    await h.sw.evaluate(() => chrome.windows.create({ url: 'pages/prompter.html', type: 'popup', width: 520, height: 360, left: 60, top: 80 }));
    const p = await opened;
    p.on('pageerror', e => h.errors.push(`prompter: ${e.message}`));
    const ready = () => p.waitForFunction(() => document.getElementById('toggle')?.onclick);
    const at = () => p.evaluate(() => ({ label: document.getElementById('toggle').textContent.trim(), y: document.getElementById('read').scrollTop }));
    const moving = async () => { const a = await at(); await sleep(500); const b = await at(); return b.label === 'Pause' && b.y > a.y && b.y - a.y < 60; };
    await ready();
    // The arrow points at the first line at the start, and stays put while the text scrolls.
    const guide = () => p.evaluate(() => {
      const r = document.createRange(); r.setStart(document.getElementById('text').firstChild, 0); r.setEnd(document.getElementById('text').firstChild, 1);
      const l = r.getBoundingClientRect(), m = document.getElementById('marker').getBoundingClientRect();
      return { line: l.y + l.height / 2 + document.getElementById('read').scrollTop, marker: m.y + m.height / 2 };
    });
    await p.click('#toggle'); await sleep(500);
    const g1 = await guide(); await sleep(400); const g2 = await guide();
    check('prompter: the arrow marks the line to read and stays put', Math.abs(g1.line - g1.marker) < 3 && g1.marker === g2.marker, { g1, g2 });
    await p.click('#toggle'); const held = await at(); await sleep(300);
    check('prompter: pause holds the place', held.label === 'Resume' && (await at()).y === held.y, held);
    await p.click('#toggle'); check('prompter: resumes', await moving());
    await p.keyboard.down('Space'); await p.keyboard.down('Space'); await p.keyboard.up('Space');
    check('prompter: holding Space pauses once', (await at()).label === 'Resume', await at());
    await p.mouse.move(250, 250);
    for (let i = 0; i < 40; i++) await p.mouse.wheel(0, 400);
    await sleep(200);
    const bar = await p.evaluate(() => ({ top: document.querySelector('.bar').getBoundingClientRect().top, scrolled: document.scrollingElement.scrollTop, over: document.scrollingElement.scrollHeight - innerHeight }));
    check('prompter: only the script scrolls, the toolbar stays', bar.top === 0 && bar.scrolled === 0 && bar.over <= 0, bar);
    for (let i = 0; i < 5; i++) await p.mouse.wheel(0, -200);
    await sleep(200);
    await p.click('#toggle'); check('prompter: resumes after scrolling past the end and back', await moving());
    await p.click('#edit'); const y = (await at()).y; await p.click('#toggle');
    check('prompter: resumes in place after editing', await moving(), y);

    // The setting is off by default and explained before it's turned on.
    const o = await h.ctx.newPage();
    await o.goto(h.url('options.html'));
    const sw = o.locator('[data-k="hidePrompter"]'), stored = () => h.sw.evaluate(async () => (await chrome.storage.sync.get('hidePrompter')).hidePrompter ?? false);
    const flip = () => o.click('[data-row="hidePrompter"] .switch');
    await sw.waitFor({ state: 'attached' });
    const states = [await sw.isChecked(), await stored()];
    await flip(); await o.waitForSelector('#hideDialog[open]'); states.push(await stored());
    await o.keyboard.press('Escape'); await sleep(200); states.push(await sw.isChecked(), await stored());
    await flip(); await o.click('#hideDialog [value="on"]'); await sleep(200); states.push(await sw.isChecked(), await stored());
    await flip(); await sleep(200); states.push(await o.locator('#hideDialog').isVisible(), await sw.isChecked(), await stored());
    check('prompter: hiding is off by default and confirmed first', JSON.stringify(states) === JSON.stringify([false, false, false, false, false, true, true, false, false, false]), states);
    check('prompter: no errors', !h.errors.length, h.errors);
    await h.ctx.close();
  },

  // The teleprompter stays out of whole-screen recordings. Recorded the way users do, through
  // the service worker and the offscreen document (which has fewer extension APIs than a page).
  // Only the desktop is simulated, in a copy of the extension: getDisplayMedia returns a canvas
  // showing the teleprompter window where it really is, late, as solid red. No real screen is
  // recorded.
  async prompterHidden() {
    const ext = path.join(out, 'ext-fake-desktop');
    fs.rmSync(ext, { recursive: true, force: true });
    fs.cpSync(path.join(root, '..', 'extension'), ext, { recursive: true });
    fs.copyFileSync(path.join(root, 'fake-desktop.js'), path.join(ext, 'pages', 'fake-desktop.js'));
    const html = path.join(ext, 'pages', 'offscreen.html');
    fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replace('<script', '<script src="fake-desktop.js"></script>\n<script'));
    const h = await launch({ ext, flags: ['--screen-info={1600x1000}', '--window-size=520,360'], viewport: null });
    const pg = await h.ctx.newPage();
    await pg.goto(h.url('library.html'));
    await h.sw.evaluate(() => chrome.storage.sync.set({ countdown: 0, openEditor: false, format: 'webm' }));
    let p = null;
    const open = async () => {
      const opened = h.ctx.waitForEvent('page');
      await pg.evaluate(() => chrome.runtime.sendMessage({ type: 'open-prompter' }));
      p = await opened; p.on('pageerror', e => h.errors.push(`prompter: ${e.message}`));
      await p.waitForFunction(() => document.getElementById('toggle')?.onclick);
    };
    const status = () => p.evaluate(() => document.getElementById('status').textContent);
    const drag = () => p.evaluate(async () => {
      const { id } = await chrome.windows.getCurrent(), x = screenX, y = screenY, dx = x > 500 ? -25 : 25, dy = y > 300 ? -10 : 10;
      for (let i = 1; i <= 12; i++) { await chrome.windows.update(id, { left: x + i * dx, top: y + i * dy }); await new Promise(r => setTimeout(r, 30)); }
      return [screenX - x, screenY - y];
    });
    const record = async ({ hide = true, onScreen = true }, during) => {
      await h.sw.evaluate(hidePrompter => chrome.storage.sync.set({ hidePrompter }), hide);
      await pg.evaluate(v => { localStorage.fakeOnScreen = v; }, onScreen ? '1' : '');
      const res = await h.sw.evaluate(() => globalThis.rsStart({ mode: 'screen', mic: false, camera: false, audio: false }));
      if (!res.ok) throw new Error(JSON.stringify(res));
      await sleep(1200);
      const extra = await during();
      await h.sw.evaluate(() => globalThis.rsControl('stop'));
      await h.waitState(x => !x, 20000);
      const rec = (await h.recordings()).sort((a, b) => b.createdAt - a.createdAt)[0];
      return { ...extra, ...await pg.evaluate(async ({ id, duration }) => {
        const { getMedia } = await import('../lib/db.js');
        const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(await getMedia(id));
        await new Promise(r => { v.onloadeddata = r; });
        const o = document.createElement('canvas'); o.width = v.videoWidth / 4; o.height = v.videoHeight / 4;
        const g = o.getContext('2d', { willReadFrequently: true });
        let red = 0, redFrames = 0, frames = 0, clocks = new Set(), seen = 0;
        for (let t = 0; t < duration - 0.1; t += 1 / 15) {
          v.currentTime = t; await new Promise(r => { v.onseeked = r; });
          g.drawImage(v, 0, 0, o.width, o.height); frames++;
          const d = g.getImageData(0, 0, o.width, o.height).data;
          for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 90) red++;
          if (red > seen) { redFrames++; seen = red; }
          const c = g.getImageData(0, o.height - 6, o.width, 1).data; let w = 0;
          while (w < o.width && c[w * 4] > 200 && c[w * 4 + 1] > 200) w++;
          clocks.add(w);
        }
        return { frames, red, redFrames, moving: clocks.size, duration, img: o.toDataURL() };
      }, rec) };
    };
    const save = (r, name) => { fs.writeFileSync(path.join(out, name), Buffer.from(r.img.split(',')[1], 'base64')); delete r.img; return r; };

    // Opened while recording, then dragged.
    const late = save(await record({}, async () => {
      await open(); await sleep(2500);
      const st = await status(), moved = await drag(); await sleep(800);
      return { st, moved };
    }), 'prompter-late.png');
    // Minimized and restored. The browser says it's back a moment after it's on screen, so a
    // glimpse can't be avoided, but it must not stay in the picture.
    const back = save(await record({}, async () => {
      const vis = v => p.evaluate(v => { Object.defineProperty(document, 'hidden', { configurable: true, value: v }); document.dispatchEvent(new Event('visibilitychange')); }, v);
      await vis(true); await sleep(1800); await vis(false); await sleep(1500);
    }), 'prompter-restored.png');
    check('prompterHidden: opened while recording, says so', /hidden from this recording/.test(late.st) && late.moved[0] !== 0, late);
    check('prompterHidden: opened while recording, never in the video', late.frames > 40 && late.red === 0, late);
    check('prompterHidden: minimized and restored, a glimpse at most', back.redFrames <= 3 && back.frames > 40, back);
    check('prompterHidden: the rest of the video keeps moving', late.moving > late.frames * 0.5, late);
    check('prompterHidden: status cleared afterwards', await p.evaluate(() => document.getElementById('statusRow').hidden));

    const on = save(await record({}, async () => { const st = await status(), moved = await drag(); await sleep(1200); return { st, moved }; }), 'prompter-mask.png');
    check('prompterHidden: open before recording, never in the video', /hidden from this recording/.test(on.st) && on.moved[0] !== 0 && on.frames > 20 && on.red === 0, on);
    const off = save(await record({ onScreen: false }, async () => ({ st: await status() })), 'prompter-other-screen.png');
    check('prompterHidden: on another screen', /on another screen/.test(off.st) && off.red === 0, off);
    const plain = save(await record({ hide: false }, async () => ({ st: await status() })), 'prompter-visible.png');
    check('prompterHidden: setting off, visible and says so', /visible in this recording/.test(plain.st) && plain.red > 0, plain);
    check('prompterHidden: no errors', !h.errors.length, h.errors);
    // The simulated desktop draws its own marks: check the real ones where the window says they are.
    await p.evaluate(() => { const c = globalThis.testCh = new BroadcastChannel('recordscreen-prompter'); c.onmessage = e => { if (e.data.type === 'marks') globalThis.testMarks = e.data.marks; }; c.postMessage({ to: 'prompter', cmd: 'status', text: 'Hidden from this recording', ok: true, marks: true }); });
    for (const editing of [false, true]) {
      await p.click(editing ? '#edit' : '#toggle').catch(() => {}); await sleep(300);
      const shot = (await p.screenshot()).toString('base64');
      const m = await p.evaluate(async shot => {
        const { findMarks } = await import('../lib/prompter-mask.js');
        const img = new Image(); img.src = `data:image/png;base64,${shot}`; await img.decode();
        const f = 0.5 * innerWidth / img.width, c = document.createElement('canvas'); // a cell (8 pt) is 4 px
        c.width = Math.round(img.width * f); c.height = Math.round(img.height * f);
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
        const { a, b } = findMarks(g.getImageData(0, 0, c.width, c.height)), said = globalThis.testMarks, top = outerHeight - innerHeight;
        return { a, b, said, off: a && b && [a.x * 2 - said.a.x, a.y * 2 + top - said.a.y, innerWidth - b.x * 2 - said.b.x, innerHeight - b.y * 2 - said.b.y] };
      }, shot);
      check(`prompterHidden: real marks found where the window says${editing ? ', while editing' : ''}`, m.off?.every(x => Math.abs(x) < 3), m);
    }
    await h.ctx.close();
    fs.rmSync(ext, { recursive: true, force: true });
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
