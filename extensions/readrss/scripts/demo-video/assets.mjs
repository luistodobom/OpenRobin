// Real screenshots of the extension for the demo video (step 1 of 2).
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/*.png + meta.json
// Then:  node scripts/demo-video/render.mjs  →  marketing/demo-video.mp4
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { setup } from '../store-screenshots.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const out = path.join(work, 'assets');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const SITE = 'https://blog.rust-lang.org/';
const W = 1280, H = 800, DPR = 2, POP_W = 380;
const meta = { W, H, DPR, popW: POP_W };
const shot = (pg, name, opts = {}) => pg.screenshot({ path: path.join(out, name), ...opts });
const box = async (pg, sel) => { const b = await pg.locator(sel).first().boundingBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };

const { ctx, E, api } = await setup({ dpr: DPR, dir: work });

// 1. The site, and its favicon for the tab strip.
const site = await ctx.newPage();
await site.goto(SITE, { waitUntil: 'networkidle' });
await site.waitForTimeout(800);
await shot(site, 'site.png');
meta.siteTitle = await site.title();
const favUrl = await site.evaluate(() => (document.querySelector('link[rel="icon"][sizes="32x32"], link[rel~="icon"]') || {}).href || '/favicon.ico');
try {
  const r = await fetch(new URL(favUrl, SITE));
  if (r.ok) fs.writeFileSync(path.join(out, 'site-fav.png'), Buffer.from(await r.arrayBuffer()));
} catch {}
meta.unreadBefore = (await api('counts')).unread ?? null;

// 2. Popup over the site: "Follow", then after following.
const pop = await ctx.newPage();
await pop.addInitScript(u => {
  const q = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async info => info?.active ? (await q({})).filter(t => (t.url || '').startsWith(u)) : q(info);
}, SITE);
await pop.setViewportSize({ width: POP_W, height: 600 });
await pop.goto(E('popup.html'));
await pop.waitForSelector('#site:not([hidden]) .srow button', { timeout: 20000 });
await pop.waitForTimeout(1500);
const fit = async () => { const h = await pop.evaluate(() => document.documentElement.scrollHeight); await pop.setViewportSize({ width: POP_W, height: Math.min(h, 600) }); return Math.min(h, 600); };
meta.popBefore = { h: await fit(), follow: await box(pop, '#site .srow button') };
await shot(pop, 'popup-before.png');
await pop.setViewportSize({ width: POP_W, height: 600 });
await pop.click('#site .srow button');
await pop.waitForSelector('#site .following', { timeout: 30000 });
await pop.waitForTimeout(2500);
meta.popAfter = { h: await fit() };
await shot(pop, 'popup-after.png');
meta.unreadAfter = Number((await pop.locator('#heading').textContent()).match(/\d+/)?.[0] || 0);
await pop.close();

// 3. The reader: the list, then a post open, then the full article.
const r = await ctx.newPage();
await r.goto(E('reader.html?view=unread'));
await r.waitForFunction(() => globalThis.rrReaderReady);
await r.click('#filter [data-v="all"]');
await r.waitForTimeout(1500);
const target = r.locator('.it:has-text("Boltzmann")').first();
await target.evaluate(el => el.scrollIntoView({ block: 'center' }));
await r.waitForTimeout(1500);
await shot(r, 'reader-list.png');
meta.reader = { post: await box(r, '.it:has-text("Boltzmann")') };
await target.click();
await r.waitForTimeout(3000);
await shot(r, 'reader-post.png');
meta.reader.star = await box(r, '#aStar');
meta.reader.full = await box(r, '#aFull');
await r.click('#aStar');
await r.waitForTimeout(600);
await shot(r, 'reader-star.png');
await r.close();

// 4. Rules (paid in the original).
const o = await ctx.newPage();
await o.goto(E('options.html#rules'));
await o.waitForFunction(() => globalThis.rrOptionsReady);
await o.waitForTimeout(800);
await o.evaluate(() => { document.querySelector('#rules').scrollIntoView(); scrollBy(0, -330); });
await o.waitForTimeout(400);
await shot(o, 'rules.png');
meta.rules = await box(o, '#rules');
await o.close();

// 5. Dark mode: follow a GitHub repository by typing its address.
const d = await ctx.newPage();
await d.emulateMedia({ colorScheme: 'dark' });
await d.goto(E('reader.html?view=all'));
await d.waitForFunction(() => globalThis.rrReaderReady);
await d.click('.nav-item:has-text("Kurzgesagt")').catch(() => {});
await d.waitForTimeout(800);
await d.click('#addBtn');
await d.waitForTimeout(400);
const text = 'github.com/rust-lang/rust';
meta.dark = { input: await box(d, '#addInput'), find: await box(d, '#addFind'), steps: 0 };
await shot(d, 'dark-0.png');
for (let i = 2; i <= text.length + 1; i += 2) {
  await d.fill('#addInput', text.slice(0, Math.min(i, text.length)));
  await shot(d, `dark-${++meta.dark.steps}.png`);
}
await d.click('#addFind');
await d.waitForSelector('#addResults .btn, #addResults button', { timeout: 30000 }).catch(() => {});
await d.waitForTimeout(800);
await shot(d, 'dark-found.png');
await d.close();

fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
await ctx.close();
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
console.log('wrote', fs.readdirSync(out).length, 'files to', out, JSON.stringify(meta));
fs.rmSync(path.join(root, 'test', '.store-shots'), { recursive: true, force: true });
