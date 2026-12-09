// End-to-end tests of the shipped extension (real manifest and permissions) on local fixtures.
// Writes test/out/results.json and screenshots to test/out.
//
//   node test/run.mjs [--headed]
import fs from 'fs';
import path from 'path';
import { fixtureServer, buildExt, launch, agent, sleep, until, checker, out } from './lib.mjs';

const headed = process.argv.includes('--headed');
const { server, base, other } = await fixtureServer();
const ext = buildExt();
const { results, check } = checker();
const { ctx, sw, extId, page, errors } = await launch('run', ext, { headless: !headed });
const E = p => `chrome-extension://${extId}/pages/${p}`;
const vid = (pg = page) => pg.evaluate(() => { const v = document.querySelector('video,audio'); return { rate: v.playbackRate, t: v.currentTime, paused: v.paused, pp: v.preservesPitch }; });
const A = (fn, ...a) => agent(page, fn, ...a);
// Wait until the loudest output frequency settles near `hz`.
const peakNear = async (hz, tol = 8) => (await until(async () => { const p = await A('peak'); return p && Math.abs(p.hz - hz) < tol ? p : null; }, 5000)) || A('peak');


// Opens the popup as a page, pointed at the tab of `target` (a page or frame with the agent):
// a headless browser can't click the toolbar button.
async function openPopup(target, { w = 360, h = 600 } = {}) {
  const id = (await until(() => agent(target, 'ident')))?.tabId;
  const pop = await ctx.newPage();
  await pop.addInitScript(id => {
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async info => info?.active ? [{ id }] : q(info);
  }, id);
  await pop.setViewportSize({ width: w, height: h });
  await pop.goto(E('panel.html'));
  return pop;
}

try {
  // ------------------------------------------------------------ overlay + speed
  await page.goto(`${base}/video.html`);
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
  await until(() => A('snapshot').then(s => s.hasMedia));
  await page.mouse.move(300, 300);
  await sleep(300);
  let ov = (await A('overlays'))[0];
  check('overlay shows when hovering the video', ov?.shown && ov.text === '1.00×', JSON.stringify(ov));
  await page.screenshot({ path: path.join(out, 'overlay.png'), clip: { x: 0, y: 0, width: 900, height: 560 } });
  // click + on the overlay (closed shadow root: click by coordinates)
  const r = ov.rect;
  await page.mouse.click(r.x + r.width - 16, r.y + 16);
  await sleep(150);
  check('overlay + button speeds up', (await vid()).rate === 1.25, `rate ${(await vid()).rate}`);
  await page.mouse.click(r.x + 16, r.y + 16);
  await sleep(150);
  check('overlay − button slows down', (await vid()).rate === 1, `rate ${(await vid()).rate}`);
  await page.mouse.move(1100, 700); // leave the video
  await sleep(2800);
  check('overlay hides when the pointer leaves', !(await A('overlays'))[0].shown);

  // ------------------------------------------------------------ keys
  await page.mouse.click(1100, 700);
  await page.keyboard.press('+'); await page.keyboard.press('+');
  check('“+” key twice → 1.5×', (await vid()).rate === 1.5, `rate ${(await vid()).rate}`);
  check('overlay flashes on key press', (await A('overlays'))[0].shown);
  await page.keyboard.press('-');
  check('“−” key → 1.25×', (await vid()).rate === 1.25);
  await page.keyboard.press('*');
  check('“*” key → 1×', (await vid()).rate === 1);
  await page.click('#txt');
  await page.keyboard.type('+-*');
  check('keys ignored while typing in a field', (await vid()).rate === 1 && (await page.inputValue('#txt')) === '+-*');
  await page.mouse.click(1100, 700);
  await page.keyboard.press(']'); await page.keyboard.press(']');
  let s = await A('snapshot');
  check('“]” raises pitch by semitones', s.semis === 2, `semis ${s.semis}`);
  ov = (await A('overlays'))[0];
  check('overlay shows the pitch', ov.pitch === '+2 st', ov.pitch);
  await page.keyboard.press('['); await page.keyboard.press('[');

  // Shift + wheel over the video
  await page.mouse.move(400, 300);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Shift');
  await sleep(100);
  check('Shift + wheel up over the video → faster', (await vid()).rate === 1.25, `rate ${(await vid()).rate}`);
  await page.keyboard.press('*');

  // Site resets the speed when a new video starts → PlaySpeed puts it back
  await page.keyboard.press('+');
  await page.evaluate(() => { const v = document.querySelector('video'); v.src = '/clip.webm?again'; v.load(); setTimeout(() => { v.playbackRate = 1; }, 300); });
  await sleep(1200);
  check('speed kept when the site resets it for a new video', (await vid()).rate === 1.25, `rate ${(await vid()).rate}`);
  // ... but a later change by the site's own menu is followed
  await page.waitForTimeout(2600);
  await page.evaluate(() => { document.querySelector('video').playbackRate = 1.75; });
  await sleep(200);
  s = await A('snapshot');
  check('speed changed with the site’s own menu is followed', s.speed === 1.75, `speed ${s.speed}`);
  await page.keyboard.press('*');

  // ------------------------------------------------------------ pitch through Web Audio
  await page.evaluate(() => { const v = document.querySelector('video'); v.muted = false; v.currentTime = 1; return v.play(); });
  await A('patch', { semis: 12 });
  let pk = await peakNear(880, 8);
  check('pitch +12 → 440 Hz tone plays at 880 Hz', pk && Math.abs(pk.hz - 880) < 8, JSON.stringify(pk));
  check('pitch runs in an AudioWorklet', pk?.mode === 'worklet');
  await A('patch', { semis: -5, cents: 0 });
  pk = await peakNear(329.6, 6);
  check('pitch −5 → 329.6 Hz', pk && Math.abs(pk.hz - 329.6) < 6, JSON.stringify(pk));
  await A('patch', { semis: 0, tuning: 432 });
  pk = await peakNear(448.1, 6);
  check('reference tuning 432 Hz → retuned to 440 (448 Hz tone)', pk && Math.abs(pk.hz - 448.1) < 6, JSON.stringify(pk));
  await A('patch', { tuning: 440 });
  pk = await peakNear(440, 6);
  check('neutral pitch bypasses the shifter', pk && pk.routed === false && Math.abs(pk.hz - 440) < 6, JSON.stringify(pk));
  await A('patch', { keepPitch: false, speed: 1.5 });
  pk = await peakNear(660, 8);
  check('“keep pitch” off: 1.5× raises pitch (varispeed) → 660 Hz', pk && Math.abs(pk.hz - 660) < 8 && (await vid()).pp === false, JSON.stringify(pk));
  await A('patch', { keepPitch: true, speed: 1.5 });
  pk = await peakNear(440, 8);
  check('“keep pitch” on: 1.5× keeps 440 Hz', pk && Math.abs(pk.hz - 440) < 8 && (await vid()).pp === true, JSON.stringify(pk));
  await A('act', 'reset');

  // ------------------------------------------------------------ loop + ramp + markers
  await page.evaluate(() => { document.querySelector('video').currentTime = 10; });
  await A('act', 'setLoop', { a: 10, b: 11.5, on: true });
  await sleep(3500);
  let t = (await vid()).t;
  check('A–B loop keeps playback between A and B', t >= 9.9 && t <= 11.7, `t ${t.toFixed(2)}`);
  await A('patch', { ramp: { on: true, start: 0.7, step: 0.1, target: 1 } });
  check('practice ramp starts at its start speed', (await vid()).rate === 0.7);
  await sleep(5200);
  const rr = (await vid()).rate;
  check('practice ramp speeds up on each repeat', rr > 0.7 && rr <= 1, `rate ${rr}`);
  await A('patch', { ramp: { on: false } });
  await A('act', 'clipSave', { name: 'Riff' });
  await A('act', 'setLoop', { on: false });
  await A('act', 'marker');
  await page.evaluate(() => { document.querySelector('video').currentTime = 30; });
  await A('act', 'marker');
  s = await A('snapshot');
  check('markers and saved loops are kept', s.markers.length === 2 && s.clips.length === 1 && s.clips[0].name === 'Riff');
  await A('patch', { notes: 'Practise the riff at 80%' });
  await sleep(700);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1);
  s = await until(async () => { const x = await A('snapshot'); return x.markers.length ? x : null; });
  check('markers, loops and notes survive a reload', s?.markers.length === 2 && s.clips.length === 1 && s.notes.includes('riff') && s.loop.a === 10, JSON.stringify({ m: s?.markers.length, c: s?.clips.length, a: s?.loop.a }));

  // ------------------------------------------------------------ in-page panel
  await page.mouse.move(300, 300);
  await sleep(200);
  ov = (await A('overlays'))[0];
  await page.mouse.click(ov.rect.x + ov.rect.width / 2, ov.rect.y + 16);
  const pf = await until(async () => page.frames().find(f => f.url().includes('/pages/panel.html')), 4000);
  check('clicking the speed opens the panel on the page', !!pf);
  if (pf) {
    await pf.waitForSelector('#main:not([hidden])', { timeout: 5000 });
    await pf.locator('#presets button[data-v="1.5"]').click();
    await sleep(200);
    check('panel preset sets the speed', (await vid()).rate === 1.5);
    await pf.locator('[data-step="semis:1"]').click();
    s = await A('snapshot');
    check('panel pitch + button', s.semis === 1);
    await sleep(500);
    await page.screenshot({ path: path.join(out, 'panel-inpage.png') });
    await pf.locator('.tabs [data-tab=loop]').click();
    await sleep(300);
    await page.screenshot({ path: path.join(out, 'panel-inpage-loop.png') });
    check('loop tab lists markers and saved loops', (await pf.locator('#markers li').count()) === 2 && (await pf.locator('#clips li').count()) === 1);
    await pf.locator('.tabs [data-tab=sound]').click();
    await sleep(300);
    await page.screenshot({ path: path.join(out, 'panel-inpage-sound.png') });
    await pf.locator('.tabs [data-tab=play]').click();
    await page.mouse.click(1100, 760);
    await sleep(200);
    check('clicking outside closes the panel', !(await A('panelOpen')));
    // Escape on the page closes it too. (A real key press can't be used here: Playwright waits
    // forever when the focused frame is removed by the key it sent.)
    await page.mouse.move(300, 300); await sleep(200);
    await page.mouse.click(ov.rect.x + ov.rect.width / 2, ov.rect.y + 16);
    await until(() => A('panelOpen'), 3000);
    await page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await sleep(200);
    check('Escape closes the panel', !(await A('panelOpen')));
  }
  await A('act', 'resetAll');

  // ------------------------------------------------------------ popup
  const pop = await openPopup(page);
  await pop.waitForSelector('#main:not([hidden])', { timeout: 6000 }).catch(() => {});
  check('toolbar popup connects to the page’s player', await pop.locator('#main').isVisible());
  await pop.locator('#speed').fill('2');
  await sleep(200);
  check('popup speed slider', (await vid()).rate === 2, `rate ${(await vid()).rate}`);
  await pop.screenshot({ path: path.join(out, 'popup.png') });
  await pop.locator('#menuBtn').click();
  await pop.locator('#mOff').click();
  await sleep(400);
  check('“Turn off on this site” restores 1× and removes the overlay', (await vid()).rate === 1 && (await A('overlays')).length === 0);
  await pop.waitForSelector('#off:not([hidden])');
  await pop.screenshot({ path: path.join(out, 'popup-off.png') });
  await page.mouse.click(1100, 700);
  await page.keyboard.press('+');
  check('keys do nothing on a turned-off site', (await vid()).rate === 1);
  await pop.locator('#turnOn').click();
  await sleep(400);
  check('turning back on restores the overlay', (await A('overlays')).length === 1);
  await pop.close();

  // ------------------------------------------------------------ audio element
  await page.goto(`${base}/audio.html`);
  await page.waitForFunction(() => document.querySelector('audio').readyState >= 1);
  await page.mouse.click(600, 400);
  await page.keyboard.press('+');
  check('keys work on <audio> pages', (await vid()).rate === 1.25);
  const pop2 = await openPopup(page);
  await pop2.waitForSelector('#main:not([hidden])', { timeout: 6000 }).catch(() => {});
  check('popup controls <audio>', await pop2.locator('#main').isVisible());
  await pop2.close();
  await page.keyboard.press('*');

  // ------------------------------------------------------------ cross-origin iframe player
  const embed = `${base}/embed.html?EMBED_SRC=${encodeURIComponent(`${other}/video.html`)}`;
  await page.goto(embed);
  const inner = await until(async () => page.frames().find(f => f.url().startsWith(other)));
  await inner.waitForFunction(() => document.querySelector('video').readyState >= 1);
  await until(() => agent(inner, 'snapshot').then(x => x.hasMedia));
  await page.mouse.move(290, 290); await page.mouse.move(300, 300, { steps: 3 });
  await sleep(300);
  const iov = (await agent(inner, 'overlays'))[0];
  check('overlay on a video in a cross-origin iframe', iov?.shown);
  await page.mouse.click(700, 300);
  await page.keyboard.press('+');
  check('keys work inside the embedded player', (await vid(inner)).rate === 1.25);
  const pop3 = await openPopup(inner);
  await pop3.waitForSelector('#main:not([hidden])', { timeout: 6000 }).catch(() => {});
  check('popup finds the player inside the iframe', (await pop3.locator('#speedOut').textContent()) === '1.25×' && (await pop3.locator('#site').textContent()).includes('embedded'));
  await pop3.close();
  await page.keyboard.press('*');

  // ------------------------------------------------------------ cross-origin media without CORS
  await page.goto(`${base}/xorigin.html?XSRC=${encodeURIComponent(`${other}/clip.webm`)}`);
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1);
  await until(() => A('snapshot').then(x => x.hasMedia));
  await A('patch', { semis: 3 });
  s = await A('snapshot');
  check('non-CORS cross-origin media: pitch refused (not silenced), speed still works', s.fx.ok === false && s.fx.reason === 'cors' && !(await A('peak')), JSON.stringify(s.fx));
  await A('patch', { semis: 0, speed: 1.5 });
  check('…and speed applies', (await vid()).rate === 1.5);
  const pop4 = await openPopup(page);
  await pop4.waitForSelector('#main:not([hidden])', { timeout: 6000 }).catch(() => {});
  await A('patch', { semis: 2 });
  await sleep(200);
  check('popup explains why pitch is unavailable', await pop4.locator('#fxNote').isVisible());
  await pop4.screenshot({ path: path.join(out, 'popup-cors.png') });
  await pop4.close();
  await A('act', 'resetAll');

  // ------------------------------------------------------------ CORS-enabled cross-origin media
  await page.goto(`${base}/xorigin.html?XSRC=${encodeURIComponent(`${other}/clip.webm?cors=1`)}`);
  await page.evaluate(() => { const v = document.querySelector('video'); v.crossOrigin = 'anonymous'; v.src = v.getAttribute('src'); v.muted = false; return v.play(); });
  await until(() => A('snapshot').then(x => x.hasMedia));
  await A('patch', { semis: 7 });
  await until(async () => (await A('peak'))?.db > -60, 6000);
  pk = await peakNear(659.3, 8);
  check('CORS cross-origin media: pitch works (+7 → 659 Hz)', pk && Math.abs(pk.hz - 659.3) < 8, JSON.stringify(pk));
  await A('act', 'resetAll');

  // ------------------------------------------------------------ settings page
  const opt = await ctx.newPage();
  await opt.goto(E('options.html#keys'));
  await opt.waitForFunction(() => globalThis.psOptions?.ready);
  await opt.locator('[data-key=faster]').click();
  await opt.keyboard.press('Shift+ArrowUp');
  await sleep(200);
  const keys = await sw.evaluate(() => chrome.storage.sync.get('keys'));
  check('rebinding a key on the settings page', keys.keys?.faster === 'Shift+ArrowUp', JSON.stringify(keys.keys?.faster));
  await opt.screenshot({ path: path.join(out, 'options.png'), fullPage: true });
  await page.goto(`${base}/video.html`);
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1);
  await until(() => A('snapshot').then(x => x.hasMedia));
  await page.mouse.click(1100, 700);
  await page.keyboard.press('Shift+ArrowUp');
  check('the new key works on pages', (await vid()).rate === 1.25);
  await page.keyboard.press('+');
  check('the old key no longer does', (await vid()).rate === 1.25);
  await opt.locator('#resetKeys').click();
  await sleep(200);
  await sw.evaluate(() => chrome.storage.sync.set({ overlayPos: 'bottom-right', overlayMode: 'always' }));
  await sleep(300);
  await page.mouse.move(1200, 780);
  await sleep(300);
  ov = (await A('overlays'))[0];
  const vr = await page.evaluate(() => document.querySelector('video').getBoundingClientRect().toJSON());
  check('overlay position and “always” mode settings apply', ov.shown && ov.rect.x > vr.x + vr.width / 2 && ov.rect.y > vr.y + vr.height / 2, JSON.stringify(ov.rect));
  await sw.evaluate(() => chrome.storage.sync.remove(['overlayPos', 'overlayMode']));
  await opt.close();

  // ------------------------------------------------------------ remember per site
  await sw.evaluate(() => chrome.storage.sync.set({ remember: 'site', keepAcross: false }));
  await sleep(200);
  await page.keyboard.press('*');
  await A('patch', { speed: 1.75, semis: 2 });
  await sleep(700);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1);
  await sleep(800);
  s = await A('snapshot');
  check('“remember for each site” restores speed and pitch', s.speed === 1.75 && s.semis === 2 && (await vid()).rate === 1.75, JSON.stringify({ sp: s.speed, se: s.semis }));
  await sw.evaluate(() => chrome.storage.sync.remove(['remember', 'keepAcross']));
  await A('act', 'resetAll');

  // ------------------------------------------------------------ file player
  const pl = await ctx.newPage();
  await pl.goto(E('player.html'));
  await pl.setInputFiles('#file', path.join(out, 'clip.webm'));
  await pl.waitForFunction(() => document.querySelector('video').readyState >= 2);
  const plPanel = await until(async () => pl.frames().find(f => f.url().includes('panel.html')));
  await plPanel.waitForSelector('#main:not([hidden])', { timeout: 6000 }).catch(() => {});
  check('file player opens a local file with the panel beside it', await plPanel.locator('#main').isVisible() && (await plPanel.locator('#title').textContent()) === 'clip');
  await plPanel.locator('[data-step="semis:1"]').click();
  await plPanel.locator('[data-step="speed:1"]').click();
  await sleep(300);
  check('file player: panel changes speed and pitch', (await vid(pl)).rate === 1.25);
  await pl.screenshot({ path: path.join(out, 'player.png') });
  await pl.close();

  // ------------------------------------------------------------ dark mode screenshots
  await page.emulateMedia({ colorScheme: 'dark' });
  const popd = await openPopup(page);
  await popd.emulateMedia({ colorScheme: 'dark' });
  await popd.waitForSelector('#main:not([hidden])', { timeout: 6000 }).catch(() => {});
  await popd.screenshot({ path: path.join(out, 'popup-dark.png') });
  await popd.close();

  check('no errors in extension pages', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('test run finished', false, e.stack);
} finally {
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await ctx.close();
  server.close();
  process.exitCode = failed ? 1 : 0;
}
