// Chrome Web Store listing screenshots (1280×800) of the real extension on public pages.
// Usage: node scripts/store-screenshots.mjs  →  marketing/screenshots/*.png
// Real tab recordings are made with the shipped extension (toolbar click emulated, as in tests).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launch } from '../test/lib.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
const tmp = path.join(root, 'test', '.store-shots');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const PAGES = {
  article: 'https://en.wikipedia.org/wiki/Honey_bee',
  docs: 'https://docs.python.org/3/library/turtle.html',
};
const W = 1280, H = 800;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const h = await launch({ profile: path.join(tmp, 'profile'), downloads: path.join(tmp, 'dl') });
await h.sw.evaluate(() => chrome.storage.sync.set({ countdown: 0, mic: false, openEditor: false }));
const agent = (page, fn, arg) => h.sw.evaluate(async ([u, fn, arg]) => {
  const [t] = await chrome.tabs.query({ url: u });
  const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, args: [fn, arg], func: (fn, arg) => window.__rsAgent?.[fn]?.(arg) });
  return r?.result;
}, [page.url(), fn, arg]);
const drag = async (page, pts) => {
  await page.mouse.move(...pts[0]); await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 8 });
  await page.mouse.up();
};
async function open(url) {
  const pg = await h.ctx.newPage();
  await pg.goto(url, { waitUntil: 'networkidle' }).catch(() => {});
  // Keep the shots neutral: no fundraising or cookie banners.
  await pg.addStyleTag({ content: '#siteNotice, #centralNotice, .cn-fundraising, .frb { display: none !important; }' }).catch(() => {});
  await pg.waitForTimeout(1000);
  return pg;
}
async function startRecording(page) {
  await h.clickAction(page);
  const popup = await h.popup(page);
  await popup.click('#start');
  await h.waitState(s => s?.state === 'recording', 20000);
  await page.bringToFront();
  await sleep(600);
}
async function stopRecording() {
  await h.sw.evaluate(() => globalThis.rsControl('stop'));
  await h.waitState(s => !s, 20000);
  const recs = await h.recordings();
  return recs.sort((a, b) => b.createdAt - a.createdAt)[0].id;
}
async function editor(id, scheme) {
  const pg = await h.ctx.newPage();
  await pg.emulateMedia({ colorScheme: scheme });
  await pg.setViewportSize({ width: W, height: H });
  await pg.goto(h.url(`editor.html?id=${id}`));
  await pg.waitForFunction(() => window.rs?.duration > 0);
  await pg.waitForTimeout(800);
  return pg;
}

// 1. Popup over the page about to be recorded.
const art = await open(PAGES.article);
const pageShot = await art.screenshot({ type: 'png' });
await h.clickAction(art);
const pop = await h.popup(art);
const popH = await pop.evaluate(() => Math.ceil(Math.max(...[...document.body.querySelectorAll('*')].filter(e => e.offsetParent || e === document.body.firstElementChild).map(e => e.getBoundingClientRect().bottom))) + 8);
await pop.setViewportSize({ width: 340, height: Math.min(popH, 640) });
await pop.waitForTimeout(300);
const popShot = await pop.screenshot({ type: 'png' });
await pop.close();
const comp = await h.ctx.newPage();
await comp.setViewportSize({ width: W, height: H });
await comp.setContent(`<body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative">
  <img src="data:image/png;base64,${pageShot.toString('base64')}" style="position:absolute;inset:0;filter:brightness(.96)">
  <img src="data:image/png;base64,${popShot.toString('base64')}" style="position:absolute;top:10px;right:24px;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.28),0 0 0 1px rgba(0,0,0,.08)">
</body>`);
await comp.waitForTimeout(300);
await comp.screenshot({ path: path.join(out, '1-popup.png') });
await comp.close();

// 2. Recording the tab: drawing on the page with the control bar. A fresh tab: screenshots
// change Playwright's viewport emulation, which would letterbox the tab capture.
await art.close();
const art2 = await open(PAGES.article);
await startRecording(art2);
await agent(art2, 'click', 'highlight');
await drag(art2, [[266, 240], [716, 240]]);
await agent(art2, 'click', 'rect');
await drag(art2, [[748, 312], [1018, 496]]);
await agent(art2, 'click', 'arrow');
await drag(art2, [[1160, 640], [1030, 480]]);
await agent(art2, 'click', 'pen');
await drag(art2, [[264, 530], [330, 536], [400, 529], [470, 536], [540, 530], [600, 535]]);
await agent(art2, 'click', 'pen');
await art2.mouse.move(640, 760);
await sleep(500);
await art2.screenshot({ path: path.join(out, '2-draw.png') });
await sleep(3000);
const artId = await stopRecording();

// 3. Editor: a caption and a blurred area, trimmed.
let ed = await editor(artId, 'light');
await ed.evaluate(() => {
  const D = window.rs.duration;
  window.rs.setEdits({
    trim: { start: 0.4, end: D - 0.3 }, cuts: [{ start: D * 0.55, end: D * 0.68 }], crop: null,
    texts: [{ id: 't', start: 0, end: D, x: 0.04, y: 0.8, text: 'Bees, explained in 60 seconds', size: 0.05, color: '#ffffff', bg: 'rgba(0,0,0,.65)' }],
    blurs: [{ id: 'b', start: 0, end: D, x: 0.8, y: 0.01, w: 0.19, h: 0.06 }],
  });
  window.rs.seekTo(D * 0.4);
});
await ed.click('[data-tool="text"]');
await ed.locator('.tbox').first().click().catch(() => {});
await ed.waitForTimeout(600);
await ed.screenshot({ path: path.join(out, '3-editor.png') });
await ed.close();

// 4. Dark mode: a docs page recording, download menu open.
const docs = await open(PAGES.docs);
await startRecording(docs);
for (let i = 0; i < 8; i++) { await docs.mouse.wheel(0, 120); await sleep(250); }
await sleep(1500);
const docsId = await stopRecording();
ed = await editor(docsId, 'dark');
await ed.evaluate(() => window.rs.seekTo(window.rs.duration * 0.6));
await ed.click('#dlBtn');
await ed.waitForTimeout(500);
await ed.screenshot({ path: path.join(out, '4-dark.png') });

await h.ctx.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('wrote', fs.readdirSync(out).join(', '));
