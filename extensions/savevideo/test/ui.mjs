// Screenshots of every extension page in light and dark mode, plus checks of the toolbar icon
// setting and of keyboard access to the popup's item menu. Output: test/out/ui/*.png
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const ext = path.join(root, '..', 'extension');
const out = path.join(root, 'out', 'ui');
const gen = path.join(root, 'out', 'media-src');
fs.mkdirSync(out, { recursive: true });

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/page.html') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><title>Ocean waves at sunrise</title><meta property="og:image" content="/poster.png">
      <video src="/media/src.mp4" preload="auto"></video><script>fetch('/media/fmp4/master.m3u8')</script>`);
  }
  if (u.pathname === '/nothing') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>An article</title><p>No video here.'); }
  if (u.pathname === '/poster.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(fs.readFileSync(path.join(ext, 'icons', 'icon128.png'))); }
  const f = path.join(gen, u.pathname.replace('/media/', ''));
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  const type = { '.m3u8': 'application/vnd.apple.mpegurl', '.mp4': 'video/mp4' }[path.extname(f)] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'content-length': fs.statSync(f).size });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const url = `http://127.0.0.1:${server.address().port}/page.html`;

fs.rmSync(path.join(root, '.profile-ui'), { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(path.join(root, '.profile-ui'), {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
await sw.evaluate(() => new Promise(r => { const t = setInterval(() => { if (globalThis.svState) { clearInterval(t); r(); } }, 50); }));
await new Promise(r => setTimeout(r, 1500));
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;

const page = await ctx.newPage();
await page.goto(url);
await page.waitForTimeout(2500);
const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0].id, url);

// Seed history, saved list and a running job so every state is visible.
const now = Date.now();
await sw.evaluate(({ now, url, tabId }) => {
  const h = (i, t, f, size, q, ago) => ({ id: `h${i}`, title: t, filename: f, size, date: now - ago, pageUrl: url, url, downloadId: null, kind: 'hls', mode: 'video', quality: q });
  chrome.storage.local.set({
    history: [h(1, 'Ocean waves at sunrise', 'Ocean waves at sunrise.mp4', 48_200_000, '1080p', 60_000), h(2, 'Cooking pasta in 10 minutes', 'Cooking pasta in 10 minutes.mp4', 112_000_000, '720p', 3_600_000), h(3, 'Morning news podcast', 'Morning news podcast.m4a', 21_400_000, 'audio', 90_000_000)],
    saved: [{ id: 's1', title: 'City timelapse', pageUrl: url, thumb: '', date: now - 7200_000, item: { id: 'x', kind: 'hls', url, duration: 312, variants: [], audios: [], subs: [] } }],
  });
  chrome.storage.session.set({ jobs: [{ id: 'j1', tabId, title: 'Mountain bike trail ride', kind: 'hls', mode: 'video', state: 'running', progress: { done: 46, total: 120, bytes: 61_000_000, step: 'Downloading…' }, pageUrl: url, startedAt: now }] });
}, { now, url, tabId });

const errors = [];
for (const scheme of ['light', 'dark']) {
  const shot = async (p, size) => {
    const pg = await ctx.newPage();
    pg.on('pageerror', e => errors.push(`${p}: ${e.message}`));
    pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${p}: ${m.text()}`); });
    await pg.emulateMedia({ colorScheme: scheme });
    await pg.setViewportSize(size);
    await pg.goto(E(p));
    await pg.waitForTimeout(900);
    return pg;
  };
  let pg = await shot(`popup.html?tab=${tabId}`, { width: 400, height: 420 });
  await pg.screenshot({ path: `${out}/popup-${scheme}.png` });
  // Quality menu options and the item menu (opened from the keyboard).
  await pg.focus('.media [data-act="more"]'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(200);
  const focused = await pg.evaluate(() => document.activeElement?.dataset.act);
  await pg.screenshot({ path: `${out}/popup-menu-${scheme}.png` });
  await pg.keyboard.press('Escape');
  if (focused !== 'rename') errors.push(`item menu keyboard focus: ${focused}`);
  await pg.close();

  pg = await shot('downloads.html', { width: 1200, height: 760 });
  await pg.screenshot({ path: `${out}/downloads-${scheme}.png` }); await pg.close();
  pg = await shot('downloads.html#saved', { width: 1200, height: 560 });
  await pg.screenshot({ path: `${out}/saved-${scheme}.png` }); await pg.close();
  pg = await shot('options.html', { width: 1100, height: 1000 });
  await pg.screenshot({ path: `${out}/options-${scheme}.png` });
  await pg.evaluate(() => scrollTo(0, 1200)); await pg.waitForTimeout(150);
  await pg.screenshot({ path: `${out}/options-scrolled-${scheme}.png` }); await pg.close();
}

// Empty states
await sw.evaluate(() => { chrome.storage.local.clear(); chrome.storage.session.set({ jobs: [] }); });
const blank = await ctx.newPage(); await blank.goto(`${url.replace('page.html', 'nothing')}`);
const blankTab = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0]?.id, blank.url());
let pg = await ctx.newPage(); await pg.setViewportSize({ width: 400, height: 300 });
await pg.goto(`${E('popup.html')}?tab=${blankTab}`); await pg.waitForTimeout(800);
await pg.screenshot({ path: `${out}/popup-empty.png` }); await pg.close();
pg = await ctx.newPage(); await pg.setViewportSize({ width: 1200, height: 600 });
await pg.goto(E('downloads.html')); await pg.waitForTimeout(600);
await pg.screenshot({ path: `${out}/downloads-empty.png` }); await pg.close();

// Toolbar icon setting
const iconNow = () => sw.evaluate(async () => { await new Promise(r => setTimeout(r, 400)); return globalThis.svToolbarIcon; });
const def = await iconNow();
await sw.evaluate(() => chrome.storage.sync.set({ toolbarIcon: 'white' }));
const white = await iconNow();
await sw.evaluate(() => chrome.storage.sync.remove('toolbarIcon'));
const back = await iconNow();
if (def !== 'black' || white !== 'white' || back !== 'black') errors.push(`toolbar icon setting not applied (${def}/${white}/${back})`);
// Badge setting
const badgeOn = await sw.evaluate(id => chrome.action.getBadgeText({ tabId: id }), tabId);
await sw.evaluate(() => chrome.storage.sync.set({ badge: false })); await new Promise(r => setTimeout(r, 500));
const badgeOff = await sw.evaluate(id => chrome.action.getBadgeText({ tabId: id }), tabId);
await sw.evaluate(() => chrome.storage.sync.remove('badge'));
if (badgeOn !== '2' || badgeOff !== '') errors.push(`badge on="${badgeOn}" off="${badgeOff}"`);
console.log('toolbar icon:', def, white, back, '| badge:', badgeOn, '→', JSON.stringify(badgeOff));
await ctx.close(); server.close();
console.log('ui screenshots in', out, errors.length ? errors : 'no errors');
process.exit(errors.length ? 1 : 0);
