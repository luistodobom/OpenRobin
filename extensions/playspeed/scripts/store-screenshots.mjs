// Store listing screenshots (1280×800, DPR 1) of the real extension on public pages.
// Usage: node scripts/store-screenshots.mjs  →  marketing/screenshots/*.png
//
// Uses the test build (the shipped extension plus test/bridge.js, a content script that lets
// this script set up the panel's state) and Blender's open movies on Wikimedia Commons.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildExt, launch, agent, sleep, until, DESKTOP_UA } from '../test/lib.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
fs.mkdirSync(out, { recursive: true });
const W = 1280, H = 800;
const VIDEOS = {
  sintel: 'https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm',
  tears: 'https://commons.wikimedia.org/wiki/File:Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm',
};

const ext = buildExt('.store-shots');
const { ctx, extId } = await launch('shots', ext, { userAgent: DESKTOP_UA });
const E = p => `chrome-extension://${extId}/pages/${p}`;

const V = () => [...document.querySelectorAll('video')].find(v => v.currentSrc);
async function open(url, { at = 60, scheme = 'light' } = {}) {
  const pg = await ctx.newPage();
  await pg.emulateMedia({ colorScheme: scheme });
  await pg.goto(url, { waitUntil: 'domcontentloaded' });
  // Commons shows a poster until the play button loads the player.
  await pg.locator('.mw-tmh-play, .vjs-big-play-button').first().click();
  await until(async () => (await agent(pg, 'snapshot')).duration > 300, 60000);
  await pg.evaluate(([f, t]) => { const v = eval(f)(); v.muted = true; v.currentTime = t; v.play(); }, [`(${V})`, at]);
  await until(() => pg.evaluate(f => { const v = eval(f)(); return v.readyState >= 3 && !v.seeking && v.currentTime > 0; }, `(${V})`), 30000);
  await sleep(1200);
  await pg.evaluate(f => eval(f)().pause(), `(${V})`);
  await sleep(800);
  await pg.addStyleTag({ content: '.vjs-mw-endcard { display: none !important; }' });
  await pg.evaluate(() => scrollTo(0, 0));
  return pg;
}
async function hoverVideo(pg) {
  const r = await agent(pg, 'videoRect');
  await pg.mouse.move(r.x + r.width * 0.6, r.y + r.height * 0.6);
  await sleep(300);
  return r;
}
async function openInPagePanel(pg, tab) {
  await hoverVideo(pg);
  const ov = (await agent(pg, 'overlays')).find(o => o.shown);
  await pg.mouse.click(ov.rect.x + ov.rect.width / 2, ov.rect.y + 16);
  const pf = await until(async () => pg.frames().find(f => f.url().includes('/pages/panel.html')));
  await pf.waitForSelector('#main:not([hidden])');
  if (tab) await pf.evaluate(t => globalThis.psPanel.selectTab(t), tab);
  await sleep(500);
  return pf;
}
async function popupShot(pg, { tab = 'play', scheme = 'light', h = 600 } = {}) {
  const id = (await agent(pg, 'ident')).tabId;
  const pop = await ctx.newPage();
  await pop.emulateMedia({ colorScheme: scheme });
  await pop.addInitScript(id => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async i => i?.active ? [{ id }] : q(i); }, id);
  await pop.addInitScript(t => { try { localStorage.setItem('ps-tab', t); } catch {} }, tab);
  await pop.setViewportSize({ width: 360, height: h });
  await pop.goto(E('panel.html'));
  await pop.waitForSelector('#main:not([hidden])');
  await pop.evaluate(t => globalThis.psPanel.selectTab(t), tab);
  await sleep(600);
  const ph = await pop.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
  await pop.setViewportSize({ width: 360, height: Math.min(ph, 700) });
  await sleep(500);
  const shot = await pop.screenshot({ clip: { x: 0, y: 0, width: 360, height: Math.min(ph, 700) } });
  await pop.close();
  return shot;
}
async function composite(pageShot, popShot, file, dark = false) {
  const comp = await ctx.newPage();
  await comp.setViewportSize({ width: W, height: H });
  await comp.setContent(`<body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative">
    <img src="data:image/png;base64,${pageShot.toString('base64')}" style="position:absolute;inset:0;filter:brightness(${dark ? 0.9 : 0.96})">
    <img src="data:image/png;base64,${popShot.toString('base64')}" style="position:absolute;top:10px;right:24px;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.32),0 0 0 1px rgba(${dark ? '255,255,255,.12' : '0,0,0,.08'})">
  </body>`);
  await sleep(300);
  await comp.screenshot({ path: path.join(out, file) });
  await comp.close();
}

// 1. The overlay on a video, and the panel it opens: speed and pitch.
const a = await open(VIDEOS.sintel, { at: 95 });
await agent(a, 'patch', { speed: 0.75, semis: -2 });
await openInPagePanel(a, 'play');
await a.screenshot({ path: path.join(out, '1-overlay-panel.png') });

// 2. Practice: A–B loop with a ramp, markers and saved loops (toolbar popup).
await a.keyboard.press('Escape').catch(() => {});
await agent(a, 'act', 'closePanel');
for (const [t, name] of [[30, 'Intro'], [95, 'Chase'], [212, 'Snow'], [400, 'Dragon']]) {
  await agent(a, 'act', 'seek', { t }); await agent(a, 'act', 'marker');
  const m = (await agent(a, 'snapshot')).markers.find(x => Math.abs(x.t - t) < 0.5);
  await agent(a, 'act', 'markerRename', { id: m.id, name });
}
await agent(a, 'act', 'setLoop', { a: 212, b: 236.5, on: true });
await agent(a, 'patch', { speed: 0.8, semis: 0 });
await agent(a, 'act', 'clipSave', { name: 'Snow scene, slow' });
await agent(a, 'patch', { ramp: { on: true, start: 0.7, step: 0.05, target: 1 } });
await agent(a, 'act', 'seek', { t: 220 });
await agent(a, 'act', 'playPause'); await sleep(200); await agent(a, 'act', 'playPause');
await until(() => a.evaluate(f => { const v = eval(f)(); return v.readyState >= 3 && !v.seeking; }, `(${V})`), 30000);
await sleep(1000);
await hoverVideo(a);
await composite(await a.screenshot(), await popupShot(a, { tab: 'loop' }), '2-loop-markers.png');

// 3. Sound: equalizer, vocal reducer and volume boost, in the panel on the page.
// (Sintel: Commons streams it through Media Source, which Web Audio can process; the
// Tears of Steel file is a plain cross-origin URL, where only speed works.)
const b = await open(VIDEOS.sintel, { at: 610 });
await agent(b, 'patch', { eq: { low: 4, mid: -2, high: 3 }, vocal: 0.6, volume: 1.5, semis: 3 });
await openInPagePanel(b, 'sound');
await b.screenshot({ path: path.join(out, '3-sound.png') });

// 4. Dark mode: the toolbar popup over a dark page.
const c = await open(VIDEOS.tears, { at: 420, scheme: 'dark' });
await agent(c, 'patch', { speed: 1.5, semis: 0 });
await hoverVideo(c);
await composite(await c.screenshot(), await popupShot(c, { tab: 'play', scheme: 'dark' }), '4-dark.png', true);

await ctx.close();
console.log('wrote', fs.readdirSync(out).join(', '));
