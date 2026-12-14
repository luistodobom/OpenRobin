// Chrome Web Store listing screenshots (1280×800) of the real extension with real feeds.
// Usage: node scripts/store-screenshots.mjs  →  marketing/screenshots/*.png
// Uses neutral public feeds that aren't part of the test runs.
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
const tmp = path.join(root, 'test', '.store-shots');
const ext = path.join(tmp, 'ext');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>']; // stands in for the per-site "Allow" prompts
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));

export const FEEDS = [
  ['https://www.quantamagazine.org/feed/', 'Science'],
  ['https://www.sciencedaily.com/rss/space_time.xml', 'Science'],
  ['https://hacks.mozilla.org/feed/', 'Web'],
  ['https://webkit.org/feed/', 'Web'],
  ['https://www.smithsonianmag.com/rss/latest_articles/', ''],
  ['https://www.youtube.com/feeds/videos.xml?channel_id=UCsXVk37bltHxD1rDPwtNM8Q', ''], // Kurzgesagt
];
const SITE = 'https://blog.rust-lang.org/'; // the page the popup is shown over
const W = 1280, H = 800;

export async function setup({ dpr = 1, dir = tmp } = {}) {
  const ctx = await chromium.launchPersistentContext(path.join(dir, `profile-${dpr}`), {
    channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: dpr,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  const E = p => `chrome-extension://${extId}/pages/${p}`;
  const api = (name, ...a) => sw.evaluate(([n, a]) => globalThis.rr.API[n](...a), [name, a]);
  for (const [url, folder] of FEEDS) {
    try { await api('subscribe', url, { folder }); } catch (e) { console.log('skip', url, e.message); }
  }
  // A lived-in state: some posts read, one starred with a note, two rules.
  const all = await api('list', { view: 'all', limit: 1000 });
  const old = all.items.filter(i => Date.now() - i.date > 3 * 86400e3).map(i => i.id);
  await api('setItems', old, { read: 1 });
  // Shorter names read better in the sidebar (renaming is a feature too).
  const { feeds } = await api('feeds');
  for (const f of feeds) {
    if (/smithsonian/i.test(f.url)) await api('updateFeed', f.id, { customTitle: 'Smithsonian' });
    if (/hacks\.mozilla/.test(f.url)) await api('updateFeed', f.id, { customTitle: 'Mozilla Hacks' });
    if (/youtube/.test(f.url)) await api('updateFeed', f.id, { customTitle: 'Kurzgesagt' });
  }
  // Keep only the newest few unread per feed so the popup shows a mix.
  for (const f of feeds) {
    const { items } = await api('list', { feedId: f.id, view: 'unread', limit: 100 });
    await api('setItems', items.slice(2).map(i => i.id), { read: 1 });
  }
  await api('setRules', [
    { id: 'r1', field: 'title', op: 'contains', value: 'black hole, Webb, JWST', scope: '', action: 'highlight', enabled: true },
    { id: 'r2', field: 'any', op: 'contains', value: 'sponsored, giveaway', scope: '', action: 'hide', enabled: true },
    { id: 'r3', field: 'title', op: 'regex', value: '\\bSafari\\s+\\d+', scope: 'folder:Web', action: 'notify', enabled: true },
  ]);
  await api('applyRules');
  await api('setSettings', { notify: false });
  return { ctx, sw, E, api };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { ctx, E, api } = await setup();

  // 1. Popup over a site that has a feed: "Follow" plus your unread posts.
  const site = await ctx.newPage();
  await site.goto(SITE, { waitUntil: 'networkidle' });
  await site.waitForTimeout(800);
  const pageShot = await site.screenshot({ type: 'png' });
  const pop = await ctx.newPage();
  await pop.addInitScript(u => {
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async info => info?.active ? (await q({})).filter(t => (t.url || '').startsWith(u)) : q(info);
  }, SITE);
  await pop.setViewportSize({ width: 380, height: 600 });
  await pop.goto(E('popup.html'));
  await pop.waitForSelector('#site:not([hidden]) .srow', { timeout: 15000 });
  await pop.waitForTimeout(1200);
  const popShot = await pop.screenshot({ type: 'png' });
  await pop.close();
  const comp = await ctx.newPage();
  await comp.setViewportSize({ width: W, height: H });
  await comp.setContent(`<body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative">
    <img src="data:image/png;base64,${pageShot.toString('base64')}" style="position:absolute;inset:0;filter:brightness(.96)">
    <img src="data:image/png;base64,${popShot.toString('base64')}" style="position:absolute;top:10px;right:24px;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.28),0 0 0 1px rgba(0,0,0,.08)">
  </body>`);
  await comp.waitForTimeout(400);
  await comp.screenshot({ path: path.join(out, '1-popup.png') });
  await comp.close();

  // 2. The reader with a post open.
  let r = await ctx.newPage();
  await r.goto(E('reader.html?view=unread'));
  await r.waitForFunction(() => globalThis.rrReaderReady);
  await r.click('#filter [data-v="all"]');
  await r.waitForTimeout(800);
  await r.click('.it:has-text("Boltzmann")');
  await r.waitForTimeout(3000);
  await r.screenshot({ path: path.join(out, '2-reader.png') });
  await r.close();

  // 3. Rules and feeds in settings (paid features in the original).
  r = await ctx.newPage();
  await r.goto(E('options.html#rules'));
  await r.waitForFunction(() => globalThis.rrOptionsReady);
  await r.waitForTimeout(800);
  await r.evaluate(() => { document.querySelector('#rules').scrollIntoView(); scrollBy(0, -330); });
  await r.waitForTimeout(400);
  await r.screenshot({ path: path.join(out, '3-rules.png') });
  await r.close();

  // 4. Dark mode: follow anything — here a GitHub repository's releases.
  r = await ctx.newPage();
  await r.emulateMedia({ colorScheme: 'dark' });
  await r.goto(E('reader.html?view=all'));
  await r.waitForFunction(() => globalThis.rrReaderReady);
  await r.click('.nav-item:has-text("Kurzgesagt")').catch(() => {});
  await r.waitForTimeout(800);
  await r.click('#addBtn');
  await r.fill('#addInput', 'github.com/rust-lang/rust');
  await r.click('#addFind');
  await r.waitForTimeout(500);
  await r.screenshot({ path: path.join(out, '4-dark.png') });
  await r.close();

  await ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('wrote', fs.readdirSync(out).join(', '));
}
