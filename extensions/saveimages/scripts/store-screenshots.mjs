// Chrome Web Store listing screenshots (1280×800) of the real extension on public pages.
// Usage: node scripts/store-screenshots.mjs  →  marketing/screenshots/*.png
// The pages are neutral and differ from the ones used in testing (test/sites.json).
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
const tmp = path.join(root, 'test', '.store-shots');
const ext = path.join(tmp, 'ext');
fs.rmSync(tmp, { recursive: true, force: true });
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>']; // headless has no toolbar click to grant activeTab
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));

export const PAGES = {
  birds: 'https://en.wikipedia.org/wiki/Hummingbird',
  aurora: 'https://en.wikipedia.org/wiki/Aurora',
  tulips: 'https://en.wikipedia.org/wiki/Tulip',
};
const W = 1280, H = 800;

const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
  channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;

async function open(url) {
  const pg = await ctx.newPage();
  await pg.goto(url, { waitUntil: 'networkidle' });
  // Hide Wikipedia's fundraising banner: it is not part of what the shot shows.
  await pg.addStyleTag({ content: '#siteNotice,#centralNotice,.cn-fundraising,.frb{display:none!important}' });
  await pg.waitForTimeout(800);
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, pg.url().split('#')[0]);
  return { pg, id };
}
// An extension page whose "active tab" is the given tab (headless has no toolbar popup).
async function extPage(file, tabId, size, scheme = 'light') {
  const p = await ctx.newPage();
  await p.emulateMedia({ colorScheme: scheme });
  await p.addInitScript(id => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async o => (o?.active ? [await chrome.tabs.get(id)] : q(o)); }, tabId);
  await p.setViewportSize(size);
  await p.goto(E(file));
  if (file.startsWith('images')) await p.waitForFunction(() => globalThis.siState?.().visible.length > 0);
  await p.waitForTimeout(2500); // thumbnails
  return p;
}
async function compose(file, layers) {
  const c = await ctx.newPage();
  await c.setViewportSize({ width: W, height: H });
  await c.setContent(`<body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative;background:#fff">${layers.map(l => `<img src="data:image/png;base64,${l.png.toString('base64')}" style="position:absolute;${l.style}">`).join('')}</body>`);
  await c.waitForTimeout(300);
  await c.screenshot({ path: path.join(out, file) });
  await c.close();
}
const bubble = 'border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.28),0 0 0 1px rgba(0,0,0,.08)';

// 1. The popup over an article: every image, ready to download.
const birds = await open(PAGES.birds);
await birds.pg.bringToFront();
const pageShot = await birds.pg.screenshot();
await sw.evaluate(() => chrome.storage.sync.set({ sort: 'size' }));
let p = await extPage('images.html', birds.id, { width: 780, height: 580 });
const popShot = await p.screenshot(); await p.close();
await sw.evaluate(() => chrome.storage.sync.clear());
await compose('1-popup.png', [{ png: pageShot, style: 'inset:0;filter:brightness(.96)' }, { png: popShot, style: `top:10px;right:16px;${bubble}` }]);

// 2. Filters: photos only, 300 px and up, a few selected, saving as JPG in a ZIP.
const tulips = await open(PAGES.tulips);
p = await extPage(`images.html?tab=${tulips.id}`, tulips.id, { width: W, height: H });
await p.evaluate(() => chrome.storage.sync.set({ kinds: ['photo'], minWidth: 300, minHeight: 300, convertTo: 'jpg', zip: true }));
await p.waitForTimeout(800);
for (const i of [0, 1, 2, 4, 5]) await p.locator('.tile').nth(i).click();
await p.click('#kindChip'); await p.waitForTimeout(300);
await p.screenshot({ path: path.join(out, '2-filters.png') });
await p.evaluate(() => chrome.storage.sync.clear());
await p.close();

// 3. The image editor: crop and resize a photo before saving it.
const aurora = await open(PAGES.aurora);
const big = await sw.evaluate(async id => (await globalThis.siScan(id)).items.find(i => i.alt === 'Sharing image')?.url, aurora.id);
p = await extPage(`studio.html?src=${encodeURIComponent(big)}&title=Aurora`, aurora.id, { width: W, height: H });
await p.waitForFunction(() => globalThis.siStudio?.get().w > 0, null, { timeout: 15000 });
await p.click('#crop');
const vb = await p.locator('#view').boundingBox();
await p.mouse.move(vb.x + vb.width * 0.18, vb.y + vb.height * 0.16); await p.mouse.down();
await p.mouse.move(vb.x + vb.width * 0.86, vb.y + vb.height * 0.84, { steps: 8 }); await p.mouse.up();
await p.selectOption('#format', 'webp');
await p.click('.scales [data-s="0.5"]');
await p.mouse.move(vb.x + vb.width * 0.5, vb.y + vb.height * 0.5);
await p.waitForTimeout(300);
await p.screenshot({ path: path.join(out, '3-editor.png') });
await p.close();

// 4. Dark mode side panel next to the page, list layout.
await aurora.pg.setViewportSize({ width: W - 400, height: H });
await aurora.pg.emulateMedia({ colorScheme: 'dark' });
await aurora.pg.bringToFront();
const auroraShot = await aurora.pg.screenshot();
await sw.evaluate(() => chrome.storage.sync.set({ layout: 'list', sort: 'size' }));
p = await extPage('images.html?panel=1', aurora.id, { width: 400, height: H }, 'dark');
await p.locator('.tile').nth(0).click(); await p.locator('.tile').nth(3).click();
await p.waitForTimeout(300);
const panelShot = await p.screenshot(); await p.close();
await sw.evaluate(() => chrome.storage.sync.clear());
await compose('4-dark-panel.png', [{ png: auroraShot, style: 'left:0;top:0' }, { png: panelShot, style: `right:0;top:0;border-left:1px solid #3c4043` }]);

await ctx.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('wrote', fs.readdirSync(out).join(', '));
