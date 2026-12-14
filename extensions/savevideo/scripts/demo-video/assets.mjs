// Real screenshots of the extension for the demo video (step 1 of 2).
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/*.png + meta.json
// Then:  node scripts/demo-video/render.mjs  →  marketing/demo-video.mp4
// Uses the same neutral open-content pages as the store screenshots (not the test sites).
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const out = path.join(work, 'assets');
const ext = path.join(work, 'ext');
const dl = path.join(work, 'downloads');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(dl, { recursive: true });
fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });

const STREAM = 'https://framatube.org/w/4294a720-f263-4ea4-9392-cf9cea4d5277'; // PeerTube, HLS 240p–1080p
const FILE = 'https://video.blender.org/w/ff8fe61b-026f-4f07-b66b-2a790d6f6ab1'; // Blender open movie, MP4
const W = 1280, H = 800, DPR = 2, POP_W = 400;
const meta = { W, H, DPR, POP_W };
const shot = (pg, name, opts = {}) => pg.screenshot({ path: path.join(out, name), ...opts });

const ctx = await chromium.launchPersistentContext(path.join(work, 'profile'), {
  channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: DPR,
  acceptDownloads: true, downloadsPath: dl,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required'],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
await sw.evaluate(() => new Promise(r => { const t = setInterval(() => { if (globalThis.svState) { clearInterval(t); r(); } }, 50); }));
await new Promise(r => setTimeout(r, 1500));
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;
const items = id => sw.evaluate(id => globalThis.svState(id).then(s => (s?.items || []).filter(i => !i.hidden)), id);
const job = id => sw.evaluate(id => globalThis.svJobs().find(x => x.id === id), id);
const box = async (pg, sel) => { const b = await pg.locator(sel).first().boundingBox(); return b && { x: b.x, y: b.y, w: b.width, h: b.height }; };

async function open(url, at = 42) {
  const pg = await ctx.newPage();
  await pg.goto(url, { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(3000);
  await pg.locator('video').first().click({ timeout: 3000, force: true }).catch(() => {});
  await pg.evaluate(() => { for (const v of document.querySelectorAll('video')) { v.muted = true; v.play?.().catch(() => {}); } });
  await pg.waitForTimeout(6000);
  await pg.evaluate(at => { for (const v of document.querySelectorAll('video')) { v.pause(); v.currentTime = Math.min(v.duration || 0, at); } }, at);
  for (const b of await pg.locator('button:text-is("OK"), button:text-is("Got it")').all()) await b.click({ timeout: 1000 }).catch(() => {});
  await pg.mouse.move(W - 5, H - 5);
  await pg.waitForTimeout(3500);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u.split('#')[0] + '*' }))[0]?.id, pg.url());
  return { pg, tabId, title: await pg.title() };
}
async function popupPage(tabId, scheme = 'light') {
  const pop = await ctx.newPage();
  await pop.emulateMedia({ colorScheme: scheme });
  await pop.setViewportSize({ width: POP_W, height: 600 });
  await pop.goto(`${E('popup.html')}?tab=${tabId}`);
  await pop.waitForTimeout(1500);
  return pop;
}
async function fit(pop, minH = 0) {
  await pop.setViewportSize({ width: POP_W, height: 100 });
  const h = Math.ceil(await pop.evaluate(() => document.body.getBoundingClientRect().height));
  await pop.setViewportSize({ width: POP_W, height: Math.max(minH, Math.min(h, 600)) });
  await pop.waitForTimeout(150);
  return Math.max(minH, Math.min(h, 600));
}

// 1. The stream page, playing.
const s = await open(STREAM);
await shot(s.pg, 'page-stream.png');
meta.stream = { title: s.title, url: STREAM, badge: (await items(s.tabId)).length };

// 2. Popup: the stream with its qualities.
let pop = await popupPage(s.tabId);
const hls = (await items(s.tabId)).find(i => i.kind === 'hls');
if (!hls) throw new Error('no HLS stream found on ' + STREAM);
meta.popup = { h: await fit(pop), select: await box(pop, '.media select'), download: await box(pop, '.media [data-act="download"]') };
await shot(pop, 'popup-idle.png');

// 3. Download it. Streams this short finish in a second, so the progress row is captured once
// for real and then re-rendered at each percentage by setting the popup's own bar and label.
const { jobId } = await sw.evaluate(a => globalThis.svDownload(a), { tabId: s.tabId, itemId: hls.id });
let frozen = false;
for (let i = 0; i < 100 && !frozen; i++) {
  await pop.waitForTimeout(50);
  frozen = await pop.evaluate(() => {
    const row = document.querySelector('#jobs .job');
    if (!row?.querySelector('.bar')) return false;
    const copy = row.cloneNode(true); copy.id = 'demoJob';
    document.getElementById('jobs').replaceChildren(copy);
    window.__freeze = true;
    new MutationObserver(() => { const j = document.getElementById('jobs'); if (!j.contains(document.getElementById('demoJob'))) j.replaceChildren(copy); }).observe(document.getElementById('jobs'), { childList: true });
    return true;
  });
}
if (!frozen) throw new Error('no progress row appeared');
meta.busy = { h: await fit(pop, meta.popup.h), bar: await box(pop, '#demoJob .bar') };
const total = 14.2 * 1e6;
for (let i = 0; i <= 20; i++) {
  await pop.evaluate(([p, total]) => {
    const row = document.getElementById('demoJob');
    row.querySelector('.bar').classList.remove('indet');
    const bar = row.querySelector('.bar i'); bar.style.transition = 'none'; bar.style.width = `${p * 100}%`;
    const mb = (p * total / 1e6).toFixed(1);
    const line = [...row.querySelectorAll('.meta, .status, .sub')].find(el => /%|MB|…/.test(el.textContent));
    if (line) line.textContent = `${Math.round(p * 100)}% · ${mb} MB`;
  }, [i / 20, total]);
  await pop.waitForTimeout(40);
  await shot(pop, `popup-busy-${String(i).padStart(2, '0')}.png`);
}
for (let i = 0; i < 60 && (await job(jobId))?.state === 'running'; i++) await pop.waitForTimeout(1000);
await pop.reload(); await pop.waitForTimeout(1200);
meta.done = { h: await fit(pop, meta.popup.h) };
await shot(pop, 'popup-done.png');
await pop.close();
const j = await job(jobId);
if (j?.state !== 'done') throw new Error(`download ${j?.state}: ${j?.error}`);

// 4. The saved MP4, playing in a browser tab.
const saved = fs.readdirSync(dl).map(f => path.join(dl, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
const file = path.join(work, 'saved.mp4'); fs.copyFileSync(saved, file);
meta.savedName = (j.files?.[0]?.name || `${j.filename}.mp4`).split(/[\\/]/).pop();
const player = await ctx.newPage();
await player.goto('file://' + file);
await player.waitForTimeout(1500);
await player.evaluate(() => { const v = document.querySelector('video'); v.muted = true; v.currentTime = 58; });
await player.waitForTimeout(1500);
await player.mouse.move(640, 700); // show the controls
await player.waitForTimeout(400);
await shot(player, 'player.png');
await player.close();

// 5. A plain MP4 on a second site, and the popup over it.
const f = await open(FILE, 60);
await shot(f.pg, 'page-file.png');
meta.file = { title: f.title, url: FILE, badge: (await items(f.tabId)).length };
pop = await popupPage(f.tabId);
meta.filePopup = { h: await fit(pop) };
await shot(pop, 'popup-file.png');
await pop.close();

// 6. The Downloads page.
const d = await ctx.newPage();
await d.goto(E('downloads.html'));
await d.waitForTimeout(1200);
await shot(d, 'downloads.png');
meta.downloadsFirst = await box(d, '.dl');
await d.close();

// 7. Dark mode popup over the file page.
pop = await popupPage(f.tabId, 'dark');
meta.darkPopup = { h: await fit(pop) };
await shot(pop, 'popup-dark.png');
await pop.close();

fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
await ctx.close();
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
console.log('wrote', fs.readdirSync(out).length, 'files to', out);
console.log(JSON.stringify(meta, null, 1).slice(0, 1500));
