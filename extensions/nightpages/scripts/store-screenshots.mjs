// Store listing screenshots (1280×800) of the real extension, as shipped, on public pages.
// Usage: node scripts/store-screenshots.mjs  →  marketing/screenshots/*.png
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
const tmp = path.join(root, 'test', '.store-shots');
const ext = path.join(root, 'extension');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const PAGES = {
  article: 'https://en.wikipedia.org/wiki/Aurora',
  docs: 'https://docs.python.org/3/library/datetime.html',
  book: 'https://www.gutenberg.org/cache/epub/1342/pg1342-images.html',
};
const W = 1280, H = 800;

const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
  channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;
const setTheme = t => sw.evaluate(async t => {
  const { theme } = await globalThis.NP.loadSettings();
  await chrome.storage.sync.set({ theme: { ...theme, ...t } });
}, t);
const setEnabled = on => sw.evaluate(on => chrome.storage.sync.set({ enabled: on }), on);

async function open(url, scrollY = 0) {
  const pg = await ctx.newPage();
  await pg.goto(url, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  // Wikipedia shows a fundraising banner to some visitors.
  await pg.addStyleTag({ content: '#centralNotice,#siteNotice,.cn-fundraising,[id^=frb],[class*=frb-]{display:none!important}' }).catch(() => {});
  await pg.waitForTimeout(1500);
  if (typeof scrollY === 'string') { await pg.evaluate(t => { const p = [...document.querySelectorAll('p')].find(p => p.textContent.includes(t)); scrollTo(0, p.getBoundingClientRect().top + scrollY - 140); }, scrollY); await pg.waitForTimeout(500); }
  else if (scrollY) { await pg.evaluate(y => scrollTo(0, y), scrollY); await pg.waitForTimeout(500); }
  await pg.bringToFront();
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '*' }))[0]?.id, pg.url().split('#')[0]);
  return { pg, tabId };
}
async function popupShot(tabId) {
  const pop = await ctx.newPage();
  await pop.emulateMedia({ colorScheme: 'dark' });
  await pop.setViewportSize({ width: 340, height: 600 });
  await pop.goto(E(`popup.html?tab=${tabId}`));
  await pop.waitForTimeout(800);
  const h = await pop.evaluate(() => Math.ceil(Math.max(...[...document.body.children].filter(e => !e.hidden && e.offsetParent).map(e => e.getBoundingClientRect().bottom))));
  await pop.setViewportSize({ width: 340, height: Math.min(h, 700) });
  await pop.waitForTimeout(400);
  const buf = await pop.screenshot({ type: 'png' });
  await pop.close();
  return buf;
}
const b64 = buf => `data:image/png;base64,${buf.toString('base64')}`;
async function compose(file, html) {
  const comp = await ctx.newPage();
  await comp.setViewportSize({ width: W, height: H });
  await comp.setContent(`<body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative;font-family:system-ui,-apple-system,sans-serif">${html}</body>`);
  await comp.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => {}))));
  await comp.screenshot({ path: path.join(out, file) });
  await comp.close();
}
const popupOver = (page, pop) => `
  <img src="${b64(page)}" style="position:absolute;inset:0">
  <img src="${b64(pop)}" style="position:absolute;top:10px;right:24px;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.12)">`;

// 1. Popup over a darkened article.
const art = await open(PAGES.article, 760);
await compose('1-popup.png', popupOver(await art.pg.screenshot(), await popupShot(art.tabId)));

// 2. Before / after on a docs page: the same page with NightPages off and on, split diagonally.
const docs = await open(PAGES.docs, 700);
const after = await docs.pg.screenshot();
await setEnabled(false); await docs.pg.waitForTimeout(1200);
const before = await docs.pg.screenshot();
await setEnabled(true); await docs.pg.waitForTimeout(1200);
const label = (txt, side) => `<div style="position:absolute;bottom:28px;${side}:28px;background:rgba(32,33,36,.92);color:#fff;font:600 18px system-ui;padding:9px 16px;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.3)">${txt}</div>`;
await compose('2-before-after.png', `
  <img src="${b64(before)}" style="position:absolute;inset:0">
  <img src="${b64(after)}" style="position:absolute;inset:0;clip-path:polygon(58% 0,100% 0,100% 100%,42% 100%)">
  <svg style="position:absolute;inset:0" width="${W}" height="${H}"><line x1="${W * .58}" y1="0" x2="${W * .42}" y2="${H}" stroke="#8ab4f8" stroke-width="4"/></svg>
  ${label('Without NightPages', 'left')}${label('With NightPages', 'right')}`);

// 3. Warm reading theme (sepia, a little dimmer) on a long book page, with the popup showing it.
await setTheme({ sepia: 60, brightness: 92, dimImages: 25 });
const book = await open(PAGES.book, 'truth universally acknowledged');
await compose('3-reading.png', popupOver(await book.pg.screenshot(), await popupShot(book.tabId)));
await setTheme({ sepia: 0, brightness: 100, dimImages: 0 });

// 4. Settings: theme, schedule and per-site rules, in Chrome's own dark style.
await sw.evaluate(() => chrome.storage.sync.set({ automation: 'night', siteList: ['figma.com', 'docs.google.com'] }));
const opt = await ctx.newPage();
await opt.emulateMedia({ colorScheme: 'dark' });
await opt.goto(E('options.html#schedule'));
await opt.waitForTimeout(900);
await opt.screenshot({ path: path.join(out, '4-settings.png') });

await ctx.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('wrote', fs.readdirSync(out).join(', '));
