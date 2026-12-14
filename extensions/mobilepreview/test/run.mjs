// End-to-end tests on local fixtures: loads the extension into Playwright's Chromium, opens the
// preview tab and drives it like a user. Writes screenshots and test/out/results.json.
//
//   node test/run.mjs [--headed] [--only=name]
import fs from 'fs';
import { launch, fixtureServer, openPreview, waitLoaded, deviceFrames, pointIn, tap, out, sleep } from './lib.mjs';

const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice(7);
const headed = args.includes('--headed');
const L = await launch({ name: 'run', headed, args: ['--auto-accept-this-tab-capture', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const { server, base } = await fixtureServer();
const results = {};
let failures = 0;
const check = (ok, what, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${info ? `  ${typeof info === 'string' ? info : JSON.stringify(info)}` : ''}`); if (!ok) failures++; return ok; };
const errors = [];
const watch = p => { p.on('pageerror', e => errors.push(`${p.url()}: ${e.message}`)); };
const reset = () => L.sw.evaluate(() => chrome.storage.sync.clear());

async function pngInfo(p, file) {
  // Size and alpha at a corner (transparent around the frame) and in the middle.
  return p.evaluate(async b64 => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const a = (px, py) => x.getImageData(px, py, 1, 1).data[3];
    return { w: img.width, h: img.height, corner: a(1, 1), middle: a(img.width >> 1, img.height >> 1), left: a(img.width >> 2, img.height >> 1) };
  }, fs.readFileSync(file).toString('base64'));
}
async function savedDownload(p, fn) {
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), fn()]);
  const file = `${out}/${dl.suggestedFilename()}`;
  await dl.saveAs(file);
  return file;
}

const cases = {
  async emulation() {
    const p = await openPreview(L, `${base}/probe.html`, { devices: [{ id: 'iphone-16-pro' }, { id: 'pixel-9' }, { id: 'macbook-air-13' }] });
    watch(p);
    const [ios, android, mac] = (await deviceFrames(p));
    const pi = await ios.evaluate(() => ({ ...window.probe, iw: innerWidth, coarseStyle: getComputedStyle(document.getElementById('coarse'), '::after').content, hoverStyle: getComputedStyle(document.getElementById('hov'), '::after').content, linked: getComputedStyle(document.getElementById('coarse'), '::before').content, narrow: getComputedStyle(document.getElementById('narrow')).display }));
    const pa = await android.evaluate(() => window.probe);
    const pm = await mac.evaluate(() => ({ ...window.probe, iw: innerWidth, wide: getComputedStyle(document.getElementById('wide')).display }));
    results.emulation = { ios: pi, android: pa, mac: pm };
    check(/iPhone OS/.test(pi.ua) && pi.platform === 'iPhone' && pi.uad === 'none', 'iPhone: JS user agent');
    check(pi.mtp === 5 && pi.touchIn && pi.coarse && pi.hoverNone, 'iPhone: touch support, (pointer: coarse), (hover: none)');
    check(pi.dpr === 3 && pi.sw === 402 && pi.sh === 874 && pi.iw === 402, 'iPhone: dpr, screen and viewport width', [pi.dpr, pi.sw, pi.sh, pi.iw]);
    check(/COARSE/.test(pi.coarseStyle) && !/HOVER/.test(pi.hoverStyle) && pi.narrow === 'block', 'iPhone: touch-only style rules and mobile layout', [pi.coarseStyle, pi.hoverStyle]);
    check(!/LINKED-HOVER/.test(pi.linked), 'iPhone: hover rules in a linked style sheet are off', pi.linked);
    check(/Android/.test(pa.ua) && pa.uad === 'true/Android' && Math.abs(pa.dpr - 2.625) < 1e-6, 'Pixel: Android user agent, client hints, dpr');
    check(pm.mtp === 0 && !pm.coarse && pm.wide === 'block' && pm.iw === 1470, 'MacBook: desktop, no touch, wide layout', [pm.mtp, pm.iw]);
    // Server side: the first device's user agent is sent with requests from this tab.
    const echo = await ios.evaluate(async () => (await fetch('/echo-ua')).text());
    check(/iPhone OS/.test(echo) && !/\?1|\?0/.test(echo), 'Request header User-Agent is the iPhone’s (no client hints, like Safari)', echo.split('\n')[0].slice(0, 60));
    await p.screenshot({ path: `${out}/emulation.png` });
    await p.close();
  },

  async framing() {
    // A page that forbids framing (X-Frame-Options: DENY, frame-ancestors 'none') still shows.
    const p = await openPreview(L, `${base}/probe.html?xfo=1`, { devices: [{ id: 'pixel-9' }] });
    watch(p);
    const f = (await deviceFrames(p))[0];
    const ok = await f.evaluate(() => !!window.probe).catch(() => false);
    check(ok, 'Page with X-Frame-Options: DENY is displayed');
    // Header rules are scoped to the preview tab: a normal tab keeps the real user agent and framing rules.
    const n = await L.ctx.newPage();
    await n.goto(`${base}/echo-ua`);
    const ua = await n.evaluate(() => document.body.innerText);
    check(!/Android|iPhone/.test(ua), 'Normal tab keeps the browser’s own user agent while a preview is open');
    await n.close();
    await p.close();
    await sleep(800);
    const rules = await L.sw.evaluate(() => chrome.declarativeNetRequest.getSessionRules());
    check(rules.length === 0, 'Header rules removed when the preview tab closes', rules.length);
    // An unreachable page shows a message instead of an endless blank screen.
    const q = await openPreview(L, 'http://127.0.0.1:9/', { devices: [{ id: 'pixel-9' }] });
    const msg = await q.locator('.msg b').innerText().catch(() => '');
    check(/Can’t show/.test(msg), 'Unreachable page shows a message', msg);
    await q.close();
  },

  async touch() {
    const p = await openPreview(L, `${base}/probe.html`, { devices: [{ id: 'iphone-16-pro' }] });
    watch(p);
    const f = (await deviceFrames(p))[0];
    const box = await p.locator('.dev iframe').boundingBox();
    const y0 = await f.evaluate(() => scrollY);
    // Drag up by 300 px on screen: the page scrolls by 300 / zoom, then keeps going (fling).
    const cx = box.x + box.width / 2, cy = box.y + box.height * 0.8;
    await p.mouse.move(cx, cy); await p.mouse.down();
    for (let k = 1; k <= 10; k++) { await p.mouse.move(cx, cy - k * 30); await sleep(8); }
    await p.mouse.up();
    const y1 = await f.evaluate(() => scrollY);
    await sleep(700);
    const y2 = await f.evaluate(() => scrollY);
    const touches = await f.evaluate(() => document.getElementById('touchlog').textContent);
    check(y1 > y0 + 200, 'Drag scrolls the page', [y0, y1]);
    check(y2 > y1 + 20, 'Scrolling keeps going after release (momentum)', [y1, y2]);
    check(/touches: [1-9]/.test(touches), 'Touch events reach the page', touches);
    // Dragging across a link doesn't follow it.
    await f.evaluate(() => scrollTo(0, 0)); await sleep(100);
    const { x: lx, y: ly } = await pointIn(p, 0, '#next', 0.1);
    await p.mouse.move(lx, ly); await p.mouse.down(); await p.mouse.move(lx, ly - 60, { steps: 6 }); await p.mouse.up();
    await sleep(600);
    check(/probe\.html/.test(f.url()), 'A drag that starts on a link doesn’t open it', f.url());
    // Inner scroller scrolls by drag.
    await sleep(1000); await f.evaluate(() => document.getElementById('inner').scrollIntoView({ block: 'center' })); await sleep(200);
    const { x: ix, y: iy } = await pointIn(p, 0, '#inner', 0.3, 0.85);
    await p.mouse.move(ix, iy); await p.mouse.down(); await p.mouse.move(ix, iy - 80, { steps: 8 }); await p.mouse.up();
    const it = await f.evaluate(() => document.getElementById('inner').scrollTop);
    check(it > 50, 'Drag scrolls an inner scrolling area', it);
    // A tap still clicks.
    await sleep(1200); await f.evaluate(() => scrollTo(0, 0)); await sleep(200);
    await tap(p, 0, '#next');
    await f.waitForURL(/page2/, { timeout: 5000 }).catch(() => {});
    check(/page2/.test(f.url()), 'A tap on a link opens it', f.url());
    await p.close();
  },

  async keyboard() {
    const p = await openPreview(L, `${base}/probe.html`, { devices: [{ id: 'iphone-16-pro' }] });
    watch(p);
    const f = (await deviceFrames(p))[0];
    await tap(p, 0, '#field');
    await p.waitForSelector('.kb.open', { timeout: 3000 }).catch(() => {});
    check(await p.locator('.kb.open').count() === 1, 'Keyboard opens on a text field');
    await p.screenshot({ path: `${out}/keyboard.png` });
    for (const k of ['⇧', 'h', 'i', 'space', '1']) {
      if (k === '1') await p.locator('.kb button[data-k="123"]').dispatchEvent('mousedown');
      await p.locator(`.kb button[data-k="${k}"]`).dispatchEvent('mousedown');
    }
    const v = await f.evaluate(() => document.getElementById('field').value);
    check(v === 'Hi 1', 'Keys type into the field (shift, letters, space, numbers)', v);
    await p.keyboard.press('Backspace');
    await f.evaluate(() => document.activeElement.blur());
    await sleep(300);
    check(await p.locator('.kb.open').count() === 0, 'Keyboard closes when the field loses focus');
    // Return submits the form.
    await tap(p, 0, '#q');
    await p.locator('.kb button[data-k="x"]').dispatchEvent('mousedown');
    await p.locator('.kb button[data-k="return"]').dispatchEvent('mousedown');
    await f.waitForURL(/q=x/, { timeout: 5000 }).catch(() => {});
    check(/q=x/.test(f.url()), 'Return submits the form', f.url());
    await p.close();
  },

  async sync() {
    const p = await openPreview(L, `${base}/probe.html`, { devices: [{ id: 'iphone-16-pro' }, { id: 'pixel-9' }, { id: 'ipad-mini' }] });
    watch(p);
    const fr = (await deviceFrames(p));
    await fr[0].evaluate(() => scrollTo(0, (document.scrollingElement.scrollHeight - innerHeight) / 2));
    await sleep(600);
    const fracs = await Promise.all(fr.map(f => f.evaluate(() => scrollY / (document.scrollingElement.scrollHeight - innerHeight))));
    check(fracs.every(x => Math.abs(x - 0.5) < 0.03), 'Scroll is synced across devices', fracs.map(x => x.toFixed(3)));
    // Following a link on one device takes the others along.
    await fr[1].evaluate(() => scrollTo(0, 0));
    await tap(p, 1, '#next');
    await p.waitForFunction(() => mobilePreview.instances.every(i => /page2/.test(i.url)), null, { timeout: 8000 }).catch(() => {});
    const urls = await p.evaluate(() => mobilePreview.instances.map(i => i.url));
    check(urls.every(u => /page2/.test(u)), 'Navigation is synced across devices', urls);
    check(/page2/.test(await p.inputValue('#url')), 'Address bar shows the new page');
    // Back on the toolbar goes back everywhere.
    await p.click('#back');
    await p.waitForFunction(() => mobilePreview.instances.every(i => /probe/.test(i.url)), null, { timeout: 8000 }).catch(() => {});
    check((await p.evaluate(() => mobilePreview.instances.map(i => i.url))).every(u => /probe/.test(u)), 'Back goes back on every device');
    // target=_blank stays in the device.
    await sleep(800);
    await tap(p, 0, '#blank');
    await fr[0].waitForURL(/page2/, { timeout: 5000 }).catch(() => {});
    check(/page2/.test(fr[0].url()) && L.ctx.pages().length <= 3, 'Links that open a new tab stay in the device', fr[0].url());
    await sleep(800);
    // Status bar picks up the dark page colour.
    const sbColor = await p.evaluate(() => getComputedStyle(document.querySelector('.sb')).color);
    check(sbColor === 'rgb(255, 255, 255)', 'Status bar text turns white on a dark page', sbColor);
    // Address bar entry.
    await p.fill('#url', `${base}/probe.html#typed`); await p.press('#url', 'Enter');
    await p.waitForFunction(() => mobilePreview.instances.every(i => /typed/.test(i.url)), null, { timeout: 8000 }).catch(() => {});
    check((await p.evaluate(() => mobilePreview.instances.map(i => i.url))).every(u => /typed/.test(u)), 'Typing an address loads it on every device');
    await p.screenshot({ path: `${out}/sync.png` });
    // Unlink: scrolling one no longer scrolls the others.
    await p.click('#syncBtn'); await sleep(300);
    await waitLoaded(p);
    const fr2 = (await deviceFrames(p));
    await fr2[0].evaluate(() => scrollTo(0, 900)); await sleep(500);
    const ys = await Promise.all(fr2.map(f => f.evaluate(() => scrollY)));
    check(ys[0] > 800 && ys[1] < 50, 'Unlinked devices scroll separately', ys);
    await p.click('#syncBtn');
    await p.close();
  },

  async devices() {
    const p = await openPreview(L, `${base}/probe.html`, { devices: [{ id: 'iphone-se' }] });
    watch(p);
    // Add a device from the picker.
    await p.click('#addBtn');
    await p.fill('#pickerQ', 'galaxy s25 ultra');
    await p.press('#pickerQ', 'Enter');
    await waitLoaded(p);
    check(await p.evaluate(() => mobilePreview.instances.map(i => i.id).join()) === 'iphone-se,galaxy-s25-ultra', 'Add a device from the menu');
    // Rotate.
    await p.locator('.dev').nth(1).locator('[data-a="rotate"]').click();
    await waitLoaded(p);
    const land = await (await deviceFrames(p))[1].evaluate(() => ({ w: innerWidth, h: innerHeight, sw: screen.width }));
    check(land.w > land.h && land.sw === 891, 'Rotate to landscape', land);
    await p.screenshot({ path: `${out}/devices-landscape.png` });
    // Change a device.
    await p.locator('.dev').nth(0).locator('[data-a="pick"]').click();
    await p.locator('#pickerList .item', { hasText: 'Responsive' }).click();
    await waitLoaded(p);
    const r0 = await (await deviceFrames(p))[0].evaluate(() => innerWidth);
    const h = p.locator('.rz.e');
    const hb = await h.boundingBox();
    await p.mouse.move(hb.x + 8, hb.y + hb.height / 2); await p.mouse.down();
    await p.mouse.move(hb.x + 108, hb.y + hb.height / 2, { steps: 5 }); await p.mouse.up();
    await sleep(300);
    const r1 = await (await deviceFrames(p))[0].evaluate(() => innerWidth);
    const dims = await p.locator('.dev').nth(0).locator('.dims input').first().inputValue();
    check(r1 > r0 + 50 && +dims === r1, 'Responsive device resizes by dragging', [r0, r1, dims]);
    await p.locator('.dev').nth(0).locator('.dims input').nth(0).fill('375');
    await p.locator('.dev').nth(0).locator('.dims input').nth(0).press('Enter');
    await waitLoaded(p);
    check(await (await deviceFrames(p))[0].evaluate(() => innerWidth) === 375, 'Responsive width typed in');
    // Remove.
    await p.locator('.dev').nth(1).locator('[data-a="close"]').click();
    check(await p.locator('.dev').count() === 1, 'Remove a device');
    // Custom device from settings shows up in the picker.
    await L.sw.evaluate(() => chrome.storage.sync.set({ customDevices: [{ id: 'custom-kiosk', name: 'Kiosk', type: 'tablet', w: 600, h: 1024, dpr: 1.5 }] }));
    await sleep(500);
    await p.click('#addBtn');
    await p.fill('#pickerQ', 'kiosk');
    const has = await p.locator('#pickerList .item', { hasText: 'Kiosk' }).count();
    await p.press('#pickerQ', 'Enter');
    await waitLoaded(p);
    const k = await (await deviceFrames(p)).at(-1).evaluate(() => ({ dpr: devicePixelRatio, sw: screen.width }));
    check(has === 1 && k.dpr === 1.5 && k.sw === 600, 'Custom device from settings', k);
    // The layout is remembered.
    const saved = await L.sw.evaluate(() => chrome.storage.local.get('layout'));
    check(saved.layout.devices.length === 2 && saved.layout.devices[1].id === 'custom-kiosk', 'Devices are remembered for next time');
    await reset();
    await p.close();
  },

  async display() {
    const p = await openPreview(L, `${base}/probe.html`, { devices: [{ id: 'iphone-16-pro' }, { id: 'pixel-9' }] });
    watch(p);
    const ih0 = await (await deviceFrames(p))[0].evaluate(() => innerHeight);
    await p.click('#displayBtn');
    await p.click('#displayMenu [data-k="browserBars"]');
    await waitLoaded(p);
    const ih1 = await (await deviceFrames(p))[0].evaluate(() => innerHeight);
    check(ih1 > ih0 + 60, 'App mode (no address bar) gives the page more room', [ih0, ih1]);
    await p.click('#displayBtn');
    await p.click('#displayMenu [data-k="frame"]');
    await waitLoaded(p);
    check(await p.locator('svg.frame-under').count() === 0, 'Frame off');
    await p.click('#displayBtn');
    await p.click('#displayMenu [data-k="touch"]');
    await waitLoaded(p);
    const t = await (await deviceFrames(p))[0].evaluate(() => ({ mtp: navigator.maxTouchPoints, cls: document.documentElement.className }));
    check(t.mtp === 0 && !/mp-touch/.test(t.cls), 'Touch emulation off', t);
    await p.screenshot({ path: `${out}/display-off.png` });
    await reset(); await sleep(300); await waitLoaded(p);
    // Presentation mode hides the controls; Esc brings them back.
    await p.click('#moreBtn'); await p.click('#moreMenu [data-act="present"]');
    await sleep(300);
    const hidden = await p.locator('#bar').isHidden();
    await p.screenshot({ path: `${out}/presentation.png` });
    await p.keyboard.press('Escape');
    check(hidden && await p.locator('#bar').isVisible(), 'Presentation mode and Esc');
    await p.close();
  },

  async screenshots() {
    const p = await openPreview(L, `${base}/probe.html`, { devices: [{ id: 'iphone-16-pro' }, { id: 'pixel-9' }] });
    watch(p);
    // One device, with frame (PNG, transparent around it).
    let file = await savedDownload(p, async () => { await p.locator('.dev').nth(0).locator('[data-a="shot"]').click(); await p.click('#shotMenu [data-s="save"]'); });
    let i = await pngInfo(p, file);
    results.shotFrame = i;
    check(i.corner === 0 && i.middle === 255 && i.h > 700, 'Device screenshot with transparent corners', i);
    fs.copyFileSync(file, `${out}/shot-frame.png`);
    // Screen only.
    file = await savedDownload(p, async () => { await p.locator('.dev').nth(0).locator('[data-a="shot"]').click(); await p.click('#shotMenu [data-s="alt"]'); });
    i = await pngInfo(p, file);
    check(i.corner === 255 && Math.abs(i.w / i.h - 402 / 874) < 0.01, 'Screen-only screenshot has the screen’s proportions', i);
    fs.copyFileSync(file, `${out}/shot-screen.png`);
    // All devices in one image.
    file = await savedDownload(p, async () => { await p.click('#shotAllBtn'); await p.click('#shotMenu [data-s="save"]'); });
    i = await pngInfo(p, file);
    check(i.w > 600 && i.corner === 0 && i.left === 255, 'All devices in one transparent image', i);
    fs.copyFileSync(file, `${out}/shot-all.png`);
    // The layout is back to normal afterwards.
    check(await p.locator('#bar').isVisible() && !(await p.evaluate(() => document.body.classList.contains('capturing'))), 'Preview restored after a screenshot');
    // JPEG setting.
    await L.sw.evaluate(() => chrome.storage.sync.set({ shotFormat: 'jpeg' })); await sleep(300);
    file = await savedDownload(p, async () => { await p.locator('.dev').nth(1).locator('[data-a="shot"]').click(); await p.click('#shotMenu [data-s="save"]'); });
    check(/\.jpg$/.test(file) && fs.readFileSync(file).subarray(0, 2).toString('hex') === 'ffd8', 'JPEG screenshot', file.split('/').pop());
    await reset();
    await p.close();
  },

  async recording() {
    const p = await openPreview(L, `${base}/probe.html`, { devices: [{ id: 'iphone-16-pro' }] });
    watch(p);
    for (const fmt of ['auto', 'gif']) {
      await L.sw.evaluate(f => chrome.storage.sync.set({ videoFormat: f }), fmt); await sleep(300);
      await p.locator('[data-a="record"]').click();
      await p.waitForSelector('#recbar:not([hidden])', { timeout: 8000 }).catch(() => {});
      const recording = await p.locator('#recbar').isVisible();
      await (await deviceFrames(p))[0].evaluate(() => scrollTo({ top: 600, behavior: 'smooth' }));
      await sleep(2500);
      const file = await savedDownload(p, () => p.click('#recStop')).catch(e => String(e));
      const ok = recording && fs.existsSync(file) && fs.statSync(file).size > 10000;
      check(ok, `Record video (${fmt})`, ok ? `${file.split('/').pop()} ${fs.statSync(file).size} bytes` : file);
      if (ok) fs.copyFileSync(file, `${out}/recording.${file.split('.').pop()}`);
    }
    await reset();
    await p.close();
  },

  async permission() {
    // As shipped: no host access until the user allows it from the preview tab.
    const S = await launch({ name: 'perm', grant: false });
    const { server: s2, base: b2 } = await fixtureServer();
    const p = await openPreview(S, `${b2}/probe.html`, { wait: false });
    await p.waitForSelector('#perm:not([hidden])', { timeout: 5000 }).catch(() => {});
    check(await p.locator('#perm').isVisible(), 'Without site access the preview asks for it');
    await p.screenshot({ path: `${out}/permission.png` });
    const regs = await S.sw.evaluate(() => chrome.scripting.getRegisteredContentScripts());
    check(regs.length === 0, 'No device script registered without access');
    await S.ctx.close(); s2.close();
  },
};

for (const [name, fn] of Object.entries(cases)) {
  if (only && !name.includes(only)) continue;
  console.log(`--- ${name}`);
  try { await fn(); } catch (e) { check(false, `${name} threw`, e.message.split('\n').slice(0, 14).join('\n')); }
}
fs.writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
if (errors.length) console.log('page errors:', errors);
await L.ctx.close(); server.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
