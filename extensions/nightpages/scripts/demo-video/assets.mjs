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
const ext = path.join(root, 'extension'); // as shipped
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const PAGES = {
  article: ['https://en.wikipedia.org/wiki/Aurora', 'Aurora - Wikipedia', 'en.wikipedia.org', '/wiki/Aurora'],
  news: ['https://news.ycombinator.com/', 'Hacker News', 'news.ycombinator.com', '/'],
  code: ['https://github.com/python/cpython', 'GitHub - python/cpython', 'github.com', '/python/cpython'],
  book: ['https://www.gutenberg.org/cache/epub/1342/pg1342-images.html', 'Pride and Prejudice', 'www.gutenberg.org', '/cache/epub/1342/pg1342-images.html'],
};
const W = 1280, H = 800, DPR = 2;
const meta = { W, H, DPR, pages: {} };
const shot = (pg, name, opts = {}) => pg.screenshot({ path: path.join(out, name), ...opts });

const ctx = await chromium.launchPersistentContext(path.join(work, 'profile'), {
  channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: DPR,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;
const set = o => sw.evaluate(o => chrome.storage.sync.set(o), o);
const setTheme = t => sw.evaluate(async t => {
  const { theme } = await globalThis.NP.loadSettings();
  await chrome.storage.sync.set({ theme: { ...theme, ...t } });
}, t);
const box = async (pg, sel) => { const b = await pg.locator(sel).first().boundingBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };

async function open(key, scroll) {
  const [url, title, host, rest] = PAGES[key];
  const pg = await ctx.newPage();
  await pg.goto(url, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  // Wikipedia shows a fundraising banner to some visitors; keep it out of the video.
  await pg.addStyleTag({ content: '#centralNotice,#siteNotice,.cn-fundraising,[id^=frb],[class*=frb-]{display:none!important}' }).catch(() => {});
  await pg.waitForTimeout(1500);
  if (scroll) { await pg.evaluate(scroll); await pg.waitForTimeout(600); }
  await pg.bringToFront();
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0]?.id, pg.url().split('#')[0]);
  meta.pages[key] = { title, host, rest };
  return { pg, tabId };
}
// The same view with NightPages off (the "before") and on.
async function pair(key, scroll) {
  await set({ enabled: false });
  const p = await open(key, scroll);
  await shot(p.pg, `${key}-light.png`);
  await set({ enabled: true });
  await p.pg.waitForTimeout(1500);
  await shot(p.pg, `${key}-dark.png`);
  return p;
}
async function popup(tabId, name) {
  const pop = await ctx.newPage();
  await pop.emulateMedia({ colorScheme: 'dark' });
  await pop.setViewportSize({ width: 340, height: 600 });
  await pop.goto(E(`popup.html?tab=${tabId}`));
  await pop.waitForTimeout(800);
  const h = await pop.evaluate(() => Math.ceil(Math.max(...[...document.body.children].filter(e => !e.hidden && e.offsetParent).map(e => e.getBoundingClientRect().bottom))));
  await pop.setViewportSize({ width: 340, height: h });
  await pop.waitForTimeout(400);
  await shot(pop, name);
  const m = { h, enabled: await box(pop, '#enabled') };
  await pop.close();
  return m;
}

// 1. Article: before/after, and the popup turned off then on.
const art = await pair('article', () => scrollTo(0, 760));
await set({ enabled: false });
meta.popupOff = await popup(art.tabId, 'popup-off.png');
await set({ enabled: true });
meta.popupOn = await popup(art.tabId, 'popup-on.png');
// The (bright) article blurred behind the full-screen cards.
fs.copyFileSync(path.join(out, 'article-light.png'), path.join(out, 'card-bg.png'));

// 2. Low-contrast news site: before/after, and where its text is.
const news = await pair('news');
meta.newsFocus = await box(news.pg, '.titleline >> nth=2');

// 3. A site with its own dark theme: NightPages switches it on instead of recolouring.
const code = await pair('code', () => scrollTo(0, 420));

// 4. Reading: warm sepia, slightly dimmer, images dimmed.
await setTheme({ sepia: 60, brightness: 92, dimImages: 25 });
const book = await open('book', () => {
  const p = [...document.querySelectorAll('p')].find(p => p.textContent.includes('truth universally acknowledged'));
  scrollTo(0, p.getBoundingClientRect().top + scrollY - 140);
});
await shot(book.pg, 'book-dark.png');
meta.popupBook = await popup(book.tabId, 'popup-book.png');
await setTheme({ sepia: 0, brightness: 100, dimImages: 0 });

// 5. Settings: the schedule and the site list.
await set({ automation: 'night', siteList: ['figma.com', 'docs.google.com'] });
const opt = await ctx.newPage();
await opt.emulateMedia({ colorScheme: 'dark' });
await opt.goto(E('options.html#schedule'));
await opt.waitForTimeout(900);
await shot(opt, 'settings.png');
meta.settingsFocus = await box(opt, '#schedule');

fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
await ctx.close();
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-off-32.png'), path.join(out, 'toolbar-off.png'));
console.log('wrote', fs.readdirSync(out).length, 'files to', out);
