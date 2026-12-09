// Screenshots of every page of the extension in light and dark, with menus open, for a look.
// Also checks the toolbar icon setting and keyboard access to the menus.
import { launch, fixtureServer, openPreview, out, sleep } from './lib.mjs';
import fs from 'fs';
const dir = `${out}/ui`; fs.mkdirSync(dir, { recursive: true });
const L = await launch({ name: 'ui', viewport: { width: 1280, height: 800 } });
const { server, base } = await fixtureServer();
const errors = [];
for (const scheme of ['light', 'dark']) {
  const p = await L.ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.emulateMedia({ colorScheme: scheme });
  await L.sw.evaluate(d => chrome.storage.local.set({ layout: { devices: d, zoom: 'fit' } }), [{ id: 'iphone-16-pro' }, { id: 'galaxy-s25' }, { id: 'ipad-air-11' }]);
  await p.goto(L.E(`preview.html?url=${encodeURIComponent(`${base}/probe.html`)}`));
  await p.waitForFunction(() => mobilePreview.instances.every(i => i.loaded), null, { timeout: 15000 });
  await sleep(800);
  await p.screenshot({ path: `${dir}/preview-${scheme}.png` });
  await p.click('#addBtn'); await sleep(200);
  await p.screenshot({ path: `${dir}/picker-${scheme}.png` });
  await p.keyboard.press('Escape');
  await p.click('#displayBtn'); await sleep(200);
  await p.screenshot({ path: `${dir}/display-${scheme}.png` });
  await p.keyboard.press('Escape');
  // Keyboard: open a menu, arrow down, Esc returns focus to the button.
  await p.focus('#moreBtn'); await p.keyboard.press('Enter'); await sleep(150);
  await p.keyboard.press('ArrowDown');
  const f = await p.evaluate(() => document.activeElement?.dataset.act);
  await p.screenshot({ path: `${dir}/more-${scheme}.png` });
  await p.keyboard.press('Escape');
  const back = await p.evaluate(() => document.activeElement?.id);
  if (!f || back !== 'moreBtn') errors.push(`menu keyboard: ${f} → ${back}`);
  await p.locator('.dev').first().locator('[data-a="shot"]').click(); await sleep(200);
  await p.screenshot({ path: `${dir}/shot-menu-${scheme}.png` });
  await p.keyboard.press('Escape');
  await p.goto(L.E('preview.html'));
  await sleep(800);
  await p.screenshot({ path: `${dir}/empty-${scheme}.png` });
  await p.setViewportSize({ width: 1100, height: 1300 });
  await p.goto(L.E('options.html')); await sleep(600);
  await p.screenshot({ path: `${dir}/options-${scheme}.png`, fullPage: true });
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.close();
}
const iconNow = () => L.sw.evaluate(async () => { await new Promise(r => setTimeout(r, 400)); return globalThis.mpToolbarIcon; });
const def = await iconNow();
await L.sw.evaluate(() => chrome.storage.sync.set({ toolbarIcon: 'white' }));
const white = await iconNow();
await L.sw.evaluate(() => chrome.storage.sync.remove('toolbarIcon'));
if (def !== 'black' || white !== 'white' || (await iconNow()) !== 'black') errors.push(`toolbar icon ${def}/${white}`);
// Entry points: toolbar/shortcut/menu all go through mpOpenPreview with the tab's URL.
const t = await L.ctx.newPage(); await t.goto(`${base}/page2.html`);
await L.sw.evaluate(async u => { const [tab] = await chrome.tabs.query({ url: u }); await globalThis.mpOpenPreview(tab.url, tab); }, `${base}/page2.html`);
await sleep(1500);
const opened = L.ctx.pages().find(x => x.url().includes('preview.html?url='))?.url();
if (!opened?.includes(encodeURIComponent(`${base}/page2.html`))) errors.push(`open preview: ${opened}`);
const menus = await L.sw.evaluate(() => new Promise(r => chrome.contextMenus.update('mp-link', {}, () => r(!chrome.runtime.lastError))));
if (!menus) errors.push('context menu missing');
await L.ctx.close(); server.close();
console.log('ui screenshots in', dir, errors.length ? errors : 'no errors');
process.exit(errors.length ? 1 : 0);
