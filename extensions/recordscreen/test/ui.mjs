// Screenshots of every extension page in light and dark, plus the toolbar-icon setting.
// Makes one real tab recording first so the library and editor have content.
import path from 'path';
import fs from 'fs';
import { launch, serve, out, sleep } from './lib.mjs';

const dir = path.join(out, 'ui');
fs.mkdirSync(dir, { recursive: true });
const { server, base } = await serve();
const h = await launch();
const errors = [];
const page = await h.ctx.newPage();
await page.goto(`${base}/page.html`);
await h.clickAction(page);
let popup = await h.popup(page);
if (await popup.isChecked('#mic')) await popup.click('label:has(#mic)');
await popup.click('#start');
await h.waitState(s => s?.state === 'recording', 20000);
await sleep(3000);
popup = await h.popup(page);
await popup.setViewportSize({ width: 340, height: 600 });
for (const scheme of ['light', 'dark']) { await popup.emulateMedia({ colorScheme: scheme }); await popup.waitForTimeout(200); await popup.screenshot({ path: `${dir}/popup-recording-${scheme}.png` }); }
await h.sw.evaluate(() => globalThis.rsControl('stop'));
const ed = await h.waitPage(u => u.includes('editor.html'), 20000);
await ed.waitForFunction(() => window.rs?.duration > 0);
const id = new URL(ed.url()).searchParams.get('id');
await ed.close();

for (const scheme of ['light', 'dark']) {
  const open = async (p, size) => {
    const pg = await h.ctx.newPage();
    pg.on('pageerror', e => errors.push(`${p}: ${e.message}`));
    pg.on('console', m => { if (m.type() === 'error') errors.push(`${p}: ${m.text()}`); });
    await pg.emulateMedia({ colorScheme: scheme });
    if (size) await pg.setViewportSize(size);
    await pg.goto(h.url(p));
    await pg.waitForTimeout(700);
    return pg;
  };
  const tabId = await h.sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0]?.id, page.url());
  let pg = await open(`popup.html?tab=${tabId}`, { width: 340, height: 600 });
  await pg.screenshot({ path: `${dir}/popup-${scheme}.png` }); await pg.close();

  pg = await open(`editor.html?id=${id}`, { width: 1400, height: 860 });
  await pg.screenshot({ path: `${dir}/editor-${scheme}.png` });
  await pg.evaluate(D => window.rs.setEdits({ trim: { start: 0.3, end: D - 0.3 }, cuts: [{ start: 1.2, end: 1.8 }], crop: null,
    texts: [{ id: 't', start: 0, end: D, x: 0.05, y: 0.55, text: 'Click “Record” to start', size: 0.05, color: '#ffffff', bg: 'rgba(0,0,0,.6)' }],
    blurs: [{ id: 'b', start: 0, end: D, x: 0.03, y: 0.07, w: 0.3, h: 0.07 }] }), await pg.evaluate(() => window.rs.duration));
  await pg.evaluate(() => window.rs.seekTo(1));
  for (const t of ['trim', 'cut', 'crop', 'text', 'blur']) {
    await pg.click(`[data-tool="${t}"]`);
    if (t === 'text') await pg.locator('.tbox').first().click().catch(() => {});
    if (t === 'crop') { await pg.selectOption('#cropRatio', '1'); }
    await pg.waitForTimeout(300);
    await pg.screenshot({ path: `${dir}/editor-${t}-${scheme}.png` });
    if (t === 'crop') await pg.click('#resetCrop');
  }
  await pg.click('[data-tool="blur"]'); // tool off: the edited preview
  await pg.click('#dlBtn'); await pg.waitForTimeout(200);
  await pg.screenshot({ path: `${dir}/editor-menu-${scheme}.png` });
  await pg.keyboard.press('Escape');
  await pg.evaluate(() => window.rs.setEdits({}));
  await pg.close();

  pg = await open('library.html', { width: 1200, height: 760 });
  await pg.screenshot({ path: `${dir}/library-${scheme}.png` });
  await pg.click('.cap .check', { force: true }); await pg.waitForTimeout(150);
  await pg.screenshot({ path: `${dir}/library-selected-${scheme}.png` }); await pg.close();

  pg = await open('options.html', { width: 1100, height: 1000 });
  await pg.screenshot({ path: `${dir}/options-${scheme}.png` });
  await pg.evaluate(() => scrollTo(0, 1200)); await pg.waitForTimeout(150);
  await pg.screenshot({ path: `${dir}/options-scrolled-${scheme}.png` });
  await pg.click('[data-row="hidePrompter"] .switch'); await pg.waitForTimeout(200);
  await pg.screenshot({ path: `${dir}/options-hide-prompter-${scheme}.png` }); await pg.close();

  pg = await open('prompter.html', { width: 520, height: 360 });
  await pg.fill('#script', 'Hi! Today I’ll show you how to export a recording as a GIF.\n\nFirst, open the recording in the editor. You’ll find everything you recorded in the library.\n\nThen choose Export and pick GIF.');
  await pg.screenshot({ path: `${dir}/prompter-${scheme}.png` });
  await pg.click('#toggle'); await pg.mouse.move(250, 250); await pg.mouse.wheel(0, 150); await pg.waitForTimeout(300);
  await pg.click('#toggle');
  await pg.evaluate(() => new BroadcastChannel('recordscreen-prompter').postMessage({ to: 'prompter', cmd: 'status', text: 'Hidden from this recording', ok: true, marks: true }));
  await pg.waitForTimeout(200);
  await pg.screenshot({ path: `${dir}/prompter-reading-${scheme}.png` });
  await pg.mouse.move(250, 250); await pg.mouse.wheel(0, 9999); await pg.waitForTimeout(300);
  await pg.screenshot({ path: `${dir}/prompter-end-${scheme}.png` }); await pg.close();

  pg = await open('permission.html?need=microphone', { width: 900, height: 600 });
  await pg.screenshot({ path: `${dir}/permission-${scheme}.png` }); await pg.close();

  pg = await open('recorder.html?rid=none', { width: 420, height: 360 });
  await pg.screenshot({ path: `${dir}/recorder-ended-${scheme}.png` }); await pg.close();
}

// Empty library.
await h.sw.evaluate(async () => { for (const r of await new Promise(res => { const q = indexedDB.open('recordscreen'); q.onsuccess = () => { const t = q.result.transaction('recordings').objectStore('recordings').getAll(); t.onsuccess = () => res(t.result); }; })) await new Promise(res => { const q = indexedDB.open('recordscreen'); q.onsuccess = () => { const t = q.result.transaction(['recordings', 'media'], 'readwrite'); t.objectStore('recordings').delete(r.id); t.objectStore('media').delete(r.id); t.oncomplete = res; }; }); });
const empty = await h.ctx.newPage(); await empty.setViewportSize({ width: 1200, height: 700 }); await empty.goto(h.url('library.html')); await empty.waitForTimeout(500);
await empty.screenshot({ path: `${dir}/library-empty.png` });

// Toolbar icon: black by default, white when chosen.
const iconNow = () => h.sw.evaluate(async () => { await new Promise(r => setTimeout(r, 400)); return globalThis.ptpToolbarIcon; });
const def = await iconNow();
await h.sw.evaluate(() => chrome.storage.sync.set({ toolbarIcon: 'white' }));
const white = await iconNow();
await h.sw.evaluate(() => chrome.storage.sync.remove('toolbarIcon'));
const back = await iconNow();
if (def !== 'black' || white !== 'white' || back !== 'black') errors.push(`toolbar icon (${def}/${white}/${back})`);
console.log('toolbar icon:', def, white, back);

await h.ctx.close(); server.close();
fs.rmSync(h.profile, { recursive: true, force: true });
console.log('ui screenshots in', dir, errors.length ? errors : 'no errors');
process.exit(errors.length ? 1 : 0);
