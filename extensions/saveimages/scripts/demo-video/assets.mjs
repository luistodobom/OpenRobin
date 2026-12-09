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
const profile = path.join(work, 'profile');
const dlDir = path.join(work, 'downloads');
fs.rmSync(work, { recursive: true, force: true });
for (const d of [out, dlDir, path.join(profile, 'Default')]) fs.mkdirSync(d, { recursive: true });
fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>']; // headless has no toolbar click to grant activeTab
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: dlDir, prompt_for_download: false, directory_upgrade: true } }));

const BIRDS = 'https://en.wikipedia.org/wiki/Hummingbird';
const AURORA = 'https://en.wikipedia.org/wiki/Aurora';
const W = 1280, H = 800, DPR = 2, PW = 780, PH = 580;
const meta = { W, H, DPR, popup: { w: PW, h: PH } };
const shot = (pg, name, opts = {}) => pg.screenshot({ path: path.join(out, name), ...opts });
const box = async (pg, sel) => { const b = await pg.locator(sel).first().boundingBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };

const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: DPR, acceptDownloads: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
{ const p0 = ctx.pages()[0] || await ctx.newPage(); const cdp = await ctx.newCDPSession(p0); await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' }); }
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;
await sw.evaluate(() => chrome.storage.sync.set({ sort: 'size' }));

async function open(url) {
  const pg = await ctx.newPage();
  await pg.goto(url, { waitUntil: 'networkidle' });
  await pg.addStyleTag({ content: '#siteNotice,#centralNotice,.cn-fundraising,.frb{display:none!important}' });
  await pg.waitForTimeout(800);
  const id = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0].id, pg.url().split('#')[0]);
  return { pg, id };
}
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

// 1. The article.
const birds = await open(BIRDS);
await birds.pg.bringToFront();
await shot(birds.pg, 'page-birds.png');
meta.birdsTitle = await birds.pg.title();

// 2. The popup: as it opens, filtering to photos, picking a few, saving them as one ZIP.
const pop = await extPage('images.html', birds.id, { width: PW, height: PH });
await shot(pop, 'pop-0.png');
meta.popup.count0 = await pop.textContent('#count');
meta.popup.kindChip = await box(pop, '#kindChip');
await pop.click('#kindChip'); await pop.waitForTimeout(300);
await shot(pop, 'pop-menu.png');
// Every kind starts ticked (no filter): untick Graphics, then Icons & logos.
meta.popup.unticks = [];
for (const i of [1, 2]) {
  meta.popup.unticks.push(await box(pop, `#kindChecks label >> nth=${i}`));
  await pop.locator('#kindChecks label').nth(i).click(); await pop.waitForTimeout(1200);
  await shot(pop, `pop-untick-${i}.png`);
}
await pop.keyboard.press('Escape'); await pop.waitForTimeout(300);
if (await pop.locator('#kindMenu').isVisible()) { await pop.mouse.click(PW - 20, PH - 120); await pop.waitForTimeout(300); }
await shot(pop, 'pop-filtered.png');
meta.popup.tiles = [];
for (let i = 0; i < 4; i++) {
  meta.popup.tiles.push(await box(pop, `.tile >> nth=${i}`));
  await pop.locator('.tile').nth(i).click(); await pop.waitForTimeout(250);
  await shot(pop, `pop-sel-${i + 1}.png`);
}
meta.popup.zip = await box(pop, '#zip');
await pop.click('#zip'); await pop.waitForTimeout(250);
await shot(pop, 'pop-zip.png');
meta.popup.download = await box(pop, '#download');
await pop.click('#download');
// The real download: wait for Chrome to finish it, then keep its name and size.
const dl = await sw.evaluate(async () => {
  for (let i = 0; i < 120; i++) {
    const [d] = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 });
    if (d?.state === 'complete') return { name: d.filename.split(/[\\/]/).pop(), bytes: d.fileSize };
    await new Promise(r => setTimeout(r, 500));
  }
  return null;
});
if (!dl) throw new Error('the ZIP download did not finish');
meta.download = dl;
const zipBytes = fs.readFileSync(path.join(dlDir, dl.name));
if (zipBytes.readUInt32LE(0) !== 0x04034b50) throw new Error('the download is not a ZIP');
meta.download.files = zipBytes.toString('latin1').split('PK\x01\x02').length - 1;
await pop.close();

// 3. The editor: the sharing image of the Aurora article, then cropped and set to WebP.
const aurora = await open(AURORA);
const big = await sw.evaluate(async id => (await globalThis.siScan(id)).items.find(i => i.alt === 'Sharing image')?.url, aurora.id);
if (!big) throw new Error('no sharing image on the Aurora page');
const st = await extPage(`studio.html?src=${encodeURIComponent(big)}&title=Aurora`, aurora.id, { width: W, height: H });
await st.waitForFunction(() => globalThis.siStudio?.get().w > 0, null, { timeout: 15000 });
await st.mouse.move(W / 2, H - 5);
await shot(st, 'studio-0.png');
meta.studio = { crop: await box(st, '#crop'), format: await box(st, '#format'), save: await box(st, '#save') };
await st.click('#crop');
const vb = await box(st, '#view');
meta.studio.drag = [vb.x + vb.w * 0.18, vb.y + vb.h * 0.16, vb.x + vb.w * 0.86, vb.y + vb.h * 0.84];
const [x1, y1, x2, y2] = meta.studio.drag;
await st.mouse.move(x1, y1); await st.mouse.down();
await st.mouse.move(x2, y2, { steps: 8 }); await st.mouse.up();
await st.mouse.move(W / 2, H - 5);
await st.waitForTimeout(300);
await shot(st, 'studio-crop.png');
await st.selectOption('#format', 'webp');
await st.click('.scales [data-s="0.5"]');
await st.mouse.move(W / 2, H - 5);
await st.waitForTimeout(300);
await shot(st, 'studio-webp.png');
await st.close();

// 4. Dark side panel beside the article, list layout.
await aurora.pg.setViewportSize({ width: W - 400, height: H });
await aurora.pg.bringToFront();
await shot(aurora.pg, 'page-aurora.png');
meta.auroraTitle = await aurora.pg.title();
await sw.evaluate(() => chrome.storage.sync.set({ layout: 'list', sort: 'size' }));
const panel = await extPage('images.html?panel=1', aurora.id, { width: 400, height: H }, 'dark');
await shot(panel, 'panel.png');
await panel.close();

fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
await ctx.close();
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
console.log('wrote', fs.readdirSync(out).length, 'files to', out, '·', JSON.stringify(meta.download));
