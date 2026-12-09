// Screenshots of every page of the extension in light and dark, filled with real feeds.
//   node test/ui.mjs        → test/out/ui/*.png
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const ext = path.join(root, '.build-ui');
const out = path.join(root, 'out', 'ui');
fs.mkdirSync(out, { recursive: true });
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(path.join(root, '..', 'extension'), ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));

const profile = path.join(root, '.profile-ui');
fs.rmSync(profile, { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: !process.argv.includes('--headed'), viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;
const api = (name, ...a) => sw.evaluate(([n, a]) => globalThis.rr.API[n](...a), [name, a]);

const FEEDS = [
  ['https://www.theverge.com/rss/index.xml', 'News'],
  ['https://xkcd.com/atom.xml', ''],
  ['https://daringfireball.net/feeds/json', ''],
  ['https://blog.python.org/feeds/posts/default', 'Dev'],
  ['https://developer.chrome.com/static/blog/feed.xml', 'Dev'],
  ['https://www.nasa.gov/feed/', 'News'],
  ['https://www.youtube.com/feeds/videos.xml?channel_id=UCK8sQmJBp8GCxrOtXWBpyEA', ''],
];
for (const [url, folder] of FEEDS) {
  try { await api('subscribe', url, { folder }); } catch (e) { console.log('skip', url, e.message); }
}
// Some read state so the lists look lived-in.
const all = await api('list', { view: 'all', limit: 500 });
await api('setItems', all.items.filter((_, i) => i % 3 === 2).map(i => i.id), { read: 1 });
await api('setItems', [all.items[4].id], { starred: 1 });

const errors = [];
for (const scheme of ['light', 'dark']) {
  const open = async (p, size) => {
    const pg = await ctx.newPage();
    pg.on('pageerror', e => errors.push(`${p}: ${e.message}`));
    await pg.emulateMedia({ colorScheme: scheme });
    if (size) await pg.setViewportSize(size);
    await pg.goto(E(p));
    await pg.waitForTimeout(1500);
    return pg;
  };
  let pg = await open('popup.html', { width: 380, height: 600 });
  await pg.screenshot({ path: `${out}/popup-${scheme}.png` }); await pg.close();

  pg = await open('reader.html?view=unread', { width: 1440, height: 900 });
  await pg.screenshot({ path: `${out}/reader-${scheme}.png` });
  await pg.click('.it >> nth=1');
  await pg.waitForTimeout(2500);
  await pg.screenshot({ path: `${out}/reader-post-${scheme}.png` });
  await pg.click('#listMenuBtn'); await pg.waitForTimeout(200);
  await pg.screenshot({ path: `${out}/reader-menu-${scheme}.png` });
  await pg.keyboard.press('Escape');
  await pg.click('[data-nav="all"]');
  await pg.click('#addBtn'); await pg.fill('#addInput', 'github.com/microsoft/vscode'); await pg.click('#addFind'); await pg.waitForTimeout(300);
  await pg.screenshot({ path: `${out}/reader-add-${scheme}.png` });
  await pg.click('#addClose');
  await pg.setViewportSize({ width: 900, height: 800 });
  await pg.waitForTimeout(300);
  await pg.screenshot({ path: `${out}/reader-narrow-${scheme}.png` });
  await pg.close();

  pg = await open('options.html', { width: 1280, height: 900 });
  await pg.screenshot({ path: `${out}/options-${scheme}.png`, fullPage: true }); await pg.close();
}
await api('setSettings', { density: 'compact' });
const pg = await ctx.newPage();
await pg.goto(E('reader.html?view=all')); await pg.waitForTimeout(1500);
await pg.screenshot({ path: `${out}/reader-compact-light.png` });
await api('setSettings', { density: 'comfortable' });
console.log(errors.length ? errors : 'no page errors', '→', out);
await ctx.close();
