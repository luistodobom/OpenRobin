// Chrome Web Store listing screenshots (1280×800) of the real extension on public pages.
// Usage: node scripts/store-screenshots.mjs  →  marketing/screenshots/*.png
// The pages are neutral open-content videos, different from the ones used in testing.
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
const tmp = path.join(root, 'test', '.store-shots');
const ext = path.join(tmp, 'ext');
const dl = path.join(tmp, 'downloads');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(dl, { recursive: true });
fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });

const PAGES = {
  // PeerTube (HLS, 240p–1080p + audio only)
  fediverse: 'https://framatube.org/w/4294a720-f263-4ea4-9392-cf9cea4d5277',
  // Blender open movies (direct MP4 files)
  coffee: 'https://video.blender.org/w/ff8fe61b-026f-4f07-b66b-2a790d6f6ab1',
  spring: 'https://video.blender.org/w/3d95fb3d-c866-42c8-9db1-fe82f48ccb95',
};
const W = 1280, H = 800, POP_W = 400;

const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
  channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: 1,
  acceptDownloads: true, downloadsPath: dl,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
await sw.evaluate(() => new Promise(r => { const t = setInterval(() => { if (globalThis.svState) { clearInterval(t); r(); } }, 50); }));
await new Promise(r => setTimeout(r, 1500));
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;

async function open(url) {
  const pg = await ctx.newPage();
  await pg.goto(url, { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(3000);
  // Start playback the way a user would, so the player requests its streams.
  await pg.locator('video').first().click({ timeout: 3000, force: true }).catch(() => {});
  await pg.evaluate(() => { for (const v of document.querySelectorAll('video')) { v.muted = true; v.play?.().catch(() => {}); } });
  await pg.waitForTimeout(6000);
  await pg.evaluate(() => { for (const v of document.querySelectorAll('video')) { v.pause(); v.currentTime = Math.min(v.duration || 0, 42); } });
  // Dismiss notice banners (no consent is given: these are information-only notices).
  for (const b of await pg.locator('button:text-is("OK"), button:text-is("Got it")').all()) await b.click({ timeout: 1000 }).catch(() => {});
  await pg.mouse.move(W - 5, H - 5); // let the player's controls fade
  await pg.waitForTimeout(3500);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u.split('#')[0] + '*' }))[0]?.id, pg.url());
  return { pg, tabId };
}
async function popup(tabId, scheme = 'light', after) {
  const pop = await ctx.newPage();
  await pop.emulateMedia({ colorScheme: scheme });
  await pop.setViewportSize({ width: POP_W, height: 600 });
  await pop.goto(`${E('popup.html')}?tab=${tabId}`);
  await pop.waitForTimeout(1500);
  if (after) await after(pop);
  await pop.setViewportSize({ width: POP_W, height: 100 });
  const h = await pop.evaluate(() => {
    const menu = [...document.querySelectorAll('.menu')].find(m => m.getClientRects().length && getComputedStyle(m).visibility !== 'hidden');
    return Math.max(document.body.getBoundingClientRect().height, menu ? menu.getBoundingClientRect().bottom + 8 : 0);
  });
  await pop.setViewportSize({ width: POP_W, height: Math.ceil(Math.min(h, 600)) });
  await pop.waitForTimeout(200);
  const buf = await pop.screenshot({ type: 'png' });
  await pop.close();
  return buf;
}
async function compose(pageShot, popShot, file) {
  const comp = await ctx.newPage();
  await comp.setViewportSize({ width: W, height: H });
  await comp.setContent(`<body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative">
    <img src="data:image/png;base64,${pageShot.toString('base64')}" style="position:absolute;inset:0;filter:brightness(.94)">
    <img src="data:image/png;base64,${popShot.toString('base64')}" style="position:absolute;top:10px;right:24px;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.3),0 0 0 1px rgba(0,0,0,.1)">
  </body>`);
  await comp.waitForTimeout(300);
  await comp.screenshot({ path: path.join(out, file) });
  await comp.close();
}
const items = id => sw.evaluate(id => globalThis.svState(id).then(s => s?.items || []), id);
const waitJob = async (id, ms = 300000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise(r => setTimeout(r, 1000))) {
    const j = await sw.evaluate(id => globalThis.svJobs().find(x => x.id === id), id);
    if (!j || j.state !== 'running') return j;
  }
};

// 1. Popup over a PeerTube video: HLS found, quality and audio-only choices.
const fedi = await open(PAGES.fediverse);
const fediShot = await fedi.pg.screenshot({ type: 'png' });
console.log('fediverse items', (await items(fedi.tabId)).map(i => `${i.kind} ${i.title}`));
await compose(fediShot, await popup(fedi.tabId), '1-popup.png');

// 2. The result: the saved MP4 playing in a tab, with the popup's "Saved" row over it.
// (The popup is opened before each download, as a user would, so the page's title and
// poster are known.)
const [hls] = (await items(fedi.tabId)).filter(i => i.kind === 'hls');
const jobA = await sw.evaluate(a => globalThis.svDownload(a), { tabId: fedi.tabId, itemId: hls.id });
const coffee = await open(PAGES.coffee);
(await popup(coffee.tabId)); // scan the page
const coffeeItems = await items(coffee.tabId);
console.log('coffee items', coffeeItems.map(i => `${i.kind} ${i.size}`));
const jobB = coffeeItems[0] && await sw.evaluate(a => globalThis.svDownload(a), { tabId: coffee.tabId, itemId: coffeeItems[0].id });
const doneA = await waitJob(jobA.jobId); if (jobB) await waitJob(jobB.jobId);
if (doneA?.state !== 'done') throw new Error(`stream download ${doneA?.state}: ${doneA?.error}`);
const savedFile = fs.readdirSync(dl).map(f => path.join(dl, f)).find(f => /fediverse/i.test(f)) ||
  fs.readdirSync(dl).map(f => path.join(dl, f)).sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs)[0];
const mp4 = path.join(tmp, 'What is the Fediverse.mp4'); fs.copyFileSync(savedFile, mp4);
const player = await ctx.newPage();
await player.goto('file://' + mp4);
await player.waitForTimeout(1200);
await player.evaluate(() => { const v = document.querySelector('video'); v.muted = true; v.currentTime = 58; });
await player.waitForTimeout(1200);
await player.mouse.move(640, 700); await player.waitForTimeout(300);
await compose(await player.screenshot({ type: 'png' }), await popup(fedi.tabId), '2-saved.png');
await player.close();

// 3. The Downloads page: what was saved, grouped by day, with one more saved for later.
const spring = await open(PAGES.spring);
const [springItem] = await items(spring.tabId);
const dpg = await ctx.newPage();
await dpg.goto(E('downloads.html'));
if (springItem) await dpg.evaluate(a => chrome.runtime.sendMessage({ type: 'save-later', ...a }), { tabId: spring.tabId, itemId: springItem.id });
await dpg.reload();
await dpg.waitForTimeout(1200);
await dpg.screenshot({ path: path.join(out, '3-downloads.png') });
await dpg.close();

// 4. Dark mode: the popup over the (dark) Blender video site, item menu open.
const springShot = await spring.pg.screenshot({ type: 'png' });
await compose(springShot, await popup(spring.tabId, 'dark', async pop => {
  await pop.click('.media [data-act="more"]').catch(() => {});
  await pop.waitForTimeout(300);
}), '4-dark.png');

await ctx.close();
console.log('downloaded:', fs.readdirSync(dl));
fs.rmSync(tmp, { recursive: true, force: true });
console.log('wrote', fs.readdirSync(out).join(', '));
