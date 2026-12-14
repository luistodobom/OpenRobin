// Real screenshots of the extension for the demo video (step 1 of 2).
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/*.png + meta.json
// Then:  node scripts/demo-video/render.mjs  →  marketing/demo-video.mp4
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const out = path.join(work, 'assets');
const ext = path.join(work, 'ext');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>']; // headless has no toolbar click or permission prompt
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));

const ARTICLE = 'https://en.wikipedia.org/wiki/Lighthouse';
const DOCS = 'https://docs.python.org/3/tutorial/introduction.html';
const W = 1280, H = 800, DPR = 2;
const meta = { W, H, DPR };
const pad = i => String(i).padStart(2, '0');
const shot = (pg, name) => pg.screenshot({ path: path.join(out, name) });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A headed window at the display's own 2× scale: Playwright's emulated deviceScaleFactor gives
// cross-site iframes (each device's page) the wrong viewport size, so it can't be used here.
const ctx = await chromium.launchPersistentContext(path.join(work, 'profile'), {
  channel: 'chromium', headless: false, viewport: null,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, `--window-size=${W},${H + 120}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
{ // Size the window so the page area is exactly W×H.
  const pg = ctx.pages()[0] || await ctx.newPage();
  const cdp = await ctx.newCDPSession(pg);
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  for (let i = 0; i < 3; i++) {
    const { bounds } = await cdp.send('Browser.getWindowBounds', { windowId });
    const [iw, ih] = await pg.evaluate(() => [innerWidth, innerHeight]);
    if (iw === W && ih === H) break;
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + W - iw, height: bounds.height + H - ih } });
    await pg.waitForTimeout(300);
  }
  const dpr = await pg.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
  if (dpr[0] !== W || dpr[1] !== H || dpr[2] !== DPR) throw new Error(`need a ${W}×${H} page area on a 2× display, got ${dpr}`);
}
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;

const box = async (pg, loc) => {
  const b = await (typeof loc === 'string' ? pg.locator(loc).first() : loc).boundingBox();
  return { x: b.x, y: b.y, w: b.width, h: b.height };
};
const loaded = pg => pg.waitForFunction(() => window.mobilePreview?.instances.length && mobilePreview.instances.every(i => i.loaded), null, { timeout: 30000 });
// Wikipedia's campaign banners load a few seconds after the page; close them like a visitor would.
async function closeBanners(pg) {
  await pg.waitForTimeout(4500);
  for (const f of pg.frames()) if (f !== pg.mainFrame()) await f.evaluate(() => {
    [...document.querySelectorAll('#centralNotice [class*="close" i]')].filter(e => e.offsetWidth).at(-1)?.click();
  }).catch(() => {});
  await pg.waitForTimeout(800);
}
async function preview(url, devices, zoom = 'fit') {
  await sw.evaluate(l => chrome.storage.local.set({ layout: l }), { devices, zoom });
  const pg = await ctx.newPage();
  await pg.goto(E(`preview.html?url=${encodeURIComponent(url)}`));
  await loaded(pg);
  await pg.waitForTimeout(1500);
  return pg;
}
const screens = pg => pg.locator('.dev .screen').evaluateAll(els => els.map(e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; }));
/** A finger drag with the mouse, a screenshot after each step; returns the pointer positions. */
async function dragFrames(pg, prefix, from, to, n) {
  const pts = [];
  await pg.mouse.move(from.x, from.y); await pg.mouse.down();
  for (let i = 0; i < n; i++) {
    const p = i / (n - 1), e = p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const x = from.x + (to.x - from.x) * e, y = from.y + (to.y - from.y) * e;
    await pg.mouse.move(x, y, { steps: 2 });
    await sleep(140); // let synced devices catch up
    await shot(pg, `${prefix}-${pad(i)}.png`);
    pts.push([x, y]);
  }
  await pg.mouse.up();
  return pts;
}

// 1. The page in an ordinary tab.
const page = await ctx.newPage();
await page.goto(ARTICLE, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
await shot(page, 'page-view.png');
await page.close();

// 2. One click: the page on an iPhone, then a finger drag down the article.
let pg = await preview(ARTICLE, [{ id: 'iphone-16-pro' }]);
await closeBanners(pg);
meta.one = { screen: (await screens(pg))[0] };
const s1 = meta.one.screen;
meta.one.drag = await dragFrames(pg, 'one', { x: s1.x + s1.w * .55, y: s1.y + s1.h * .78 }, { x: s1.x + s1.w * .55, y: s1.y + s1.h * .18 }, 18);
await pg.close();

// 3. Add devices from the picker: Pixel 9, then iPad mini.
pg = await preview(ARTICLE, [{ id: 'iphone-16-pro' }]);
await closeBanners(pg);
meta.addBtn = await box(pg, '#addBtn');
await pg.click('#addBtn');
await pg.waitForTimeout(400);
await shot(pg, 'picker-0.png');
await pg.locator('#pickerQ').pressSequentially('Pixel', { delay: 60 });
await pg.waitForTimeout(300);
await shot(pg, 'picker-1.png');
const pixel = pg.locator('#pickerList .item[data-id="pixel-9"]');
meta.pickerItem = await box(pg, pixel);
await pixel.click();
await loaded(pg); await closeBanners(pg);
await shot(pg, 'two.png');
await pg.click('#addBtn');
await pg.locator('#pickerQ').fill('iPad mini');
await pg.locator('#pickerList .item[data-id="ipad-mini"]').click();
await loaded(pg); await closeBanners(pg);
await shot(pg, 'three.png');

// 4. Scroll one, the others follow.
meta.sync = { screens: await screens(pg) };
const s0 = meta.sync.screens[0];
meta.sync.drag = await dragFrames(pg, 'sync', { x: s0.x + s0.w * .5, y: s0.y + s0.h * .8 }, { x: s0.x + s0.w * .5, y: s0.y + s0.h * .2 }, 18);
await pg.waitForTimeout(1500);

// 5. Screenshot of all three devices, with their frames.
meta.shotBtn = await box(pg, '#shotAllBtn');
await shot(pg, 'shot-before.png');
await pg.click('#shotAllBtn');
await pg.waitForTimeout(300);
await shot(pg, 'shot-menu.png');
const save = pg.locator('#shotMenu [data-s="save"]');
meta.shotSave = await box(pg, save);
const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 30000 }), save.click()]);
await dl.saveAs(path.join(out, 'shot-result.png'));
meta.shotResult = await pg.evaluate(async src => {
  const im = new Image(); im.src = src; await im.decode(); return { w: im.naturalWidth, h: im.naturalHeight };
}, 'data:image/png;base64,' + fs.readFileSync(path.join(out, 'shot-result.png')).toString('base64'));
await pg.close();

// 6. Responsive: drag the edge to any width (fixed zoom so the page doesn't jump while dragging).
pg = await preview(DOCS, [{ id: 'responsive', w: 360, h: 700 }], 0.75);
const handle = await box(pg, '.rz.e');
meta.resp = { handle };
const hx = handle.x + handle.w / 2, hy = handle.y + handle.h / 2;
meta.resp.drag = await dragFrames(pg, 'resp', { x: hx, y: hy }, { x: hx + 620, y: hy }, 22);
await pg.close();

fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
await ctx.close();
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
console.log('wrote', fs.readdirSync(out).length, 'files to', out);
