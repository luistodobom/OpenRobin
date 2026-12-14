// Real screenshots of the extension for the demo video (step 1 of 2).
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/*.png + meta.json
// Then:  node scripts/demo-video/render.mjs  →  marketing/demo-video.mp4
// Makes real tab recordings with the shipped extension (toolbar click emulated, as in tests).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launch } from '../../test/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const out = path.join(work, 'assets');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const ARTICLE = 'https://en.wikipedia.org/wiki/Honey_bee';
const DOCS = 'https://docs.python.org/3/library/turtle.html';
const W = 1280, H = 800, DPR = 2;
const meta = { W, H, DPR };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shot = (pg, name) => pg.screenshot({ path: path.join(out, name) });
const box = async (pg, sel) => { const b = await pg.locator(sel).first().boundingBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };

const h = await launch({ dpr: DPR, profile: path.join(work, 'profile'), downloads: path.join(work, 'dl') });
await h.sw.evaluate(() => chrome.storage.sync.set({ countdown: 3, mic: false, openEditor: false }));
const agent = (page, fn, arg) => h.sw.evaluate(async ([u, fn, arg]) => {
  const [t] = await chrome.tabs.query({ url: u });
  const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, args: [fn, arg], func: (fn, arg) => window.__rsAgent?.[fn]?.(arg) });
  return r?.result;
}, [page.url(), fn, arg]);
async function open(url) {
  const pg = await h.ctx.newPage();
  await pg.goto(url, { waitUntil: 'networkidle' }).catch(() => {});
  await pg.addStyleTag({ content: '#siteNotice, #centralNotice, .cn-fundraising, .frb { display: none !important; }' }).catch(() => {});
  await pg.waitForTimeout(1000);
  return pg;
}
async function stop() {
  await h.sw.evaluate(() => globalThis.rsControl('stop'));
  await h.waitState(s => !s, 20000);
  return (await h.recordings()).sort((a, b) => b.createdAt - a.createdAt)[0].id;
}

// 1. The page, the popup, and the countdown.
// (A screenshot changes Playwright's viewport emulation and would letterbox a tab capture,
// so the still is taken in its own tab.)
const still = await open(ARTICLE);
await shot(still, 'page-view.png');
meta.pageTitle = await still.title();
await still.close();
const art = await open(ARTICLE);
await h.clickAction(art);
const pop = await h.popup(art);
const popH = await pop.evaluate(() => Math.ceil(Math.max(...[...document.body.querySelectorAll('*')].filter(e => e.offsetParent || e === document.body.firstElementChild).map(e => e.getBoundingClientRect().bottom))) + 8);
await pop.setViewportSize({ width: 340, height: popH });
await pop.waitForTimeout(300);
await shot(pop, 'popup-idle.png');
meta.popup = { w: 340, h: popH, start: await box(pop, '#start') };
await pop.click('#start');
await h.waitState(s => s?.state === 'countdown', 20000);
await art.bringToFront();
await sleep(400);
await shot(art, 'countdown.png');
await h.waitState(s => s?.state === 'recording', 10000);

// 2. Drawing while recording: one screenshot after each shape.
await art.mouse.move(1250, 620);
await sleep(1200);
await shot(art, 'rec-0.png');
const steps = [
  ['highlight', [[266, 240], [716, 240]]],
  ['rect', [[748, 312], [1018, 496]]],
  ['arrow', [[1160, 640], [1030, 480]]],
  ['pen', [[264, 530], [330, 536], [400, 529], [470, 536], [540, 530], [600, 535]]],
];
meta.rec = { steps: [], tools: {}, stop: await agent(art, 'rect', 'stop'), pause: await agent(art, 'rect', 'pause') };
for (const [i, [tool, pts]] of steps.entries()) {
  meta.rec.tools[tool] = await agent(art, 'rect', tool);
  await agent(art, 'click', tool);
  await art.mouse.move(...pts[0]); await art.mouse.down();
  for (const p of pts.slice(1)) await art.mouse.move(...p, { steps: 8 });
  await art.mouse.up();
  await agent(art, 'click', tool); // tool off again
  await art.mouse.move(1250, 620);
  await sleep(300);
  await shot(art, `rec-${i + 1}.png`);
  meta.rec.steps.push({ tool, pts });
}
await sleep(2500);
const artId = await stop();

// 3. The editor: as recorded, trimmed with a cut, then a caption and a blur, then the menu.
const ed = await h.ctx.newPage();
await ed.goto(h.url(`editor.html?id=${artId}`));
await ed.waitForFunction(() => window.rs?.duration > 0);
await ed.evaluate(() => window.rs.seekTo(window.rs.duration * 0.75));
await ed.waitForTimeout(800);
await shot(ed, 'editor-0.png');
meta.editor = { title: await ed.title(), track: await box(ed, '#trackWrap'), tools: await box(ed, '.tools'), dlBtn: await box(ed, '#dlBtn') };
await ed.evaluate(() => {
  const D = window.rs.duration;
  window.rs.setEdits({ trim: { start: 0.5, end: D - 0.4 }, cuts: [{ start: D * 0.15, end: D * 0.3 }], crop: null, texts: [], blurs: [] });
});
await ed.click('[data-tool="trim"]');
await ed.waitForTimeout(500);
await shot(ed, 'editor-trim.png');
await ed.evaluate(() => {
  const D = window.rs.duration, e = window.rs.getEdits();
  window.rs.setEdits({ ...e,
    texts: [{ id: 't', start: 0, end: D, x: 0.04, y: 0.86, text: 'Bees, explained in 60 seconds', size: 0.05, color: '#ffffff', bg: 'rgba(0,0,0,.65)' }],
    blurs: [{ id: 'b', start: 0, end: D, x: 0.8, y: 0.01, w: 0.19, h: 0.06 }] });
});
await ed.click('[data-tool="text"]');
await ed.locator('.tbox').first().click().catch(() => {});
await ed.waitForTimeout(500);
await shot(ed, 'editor-text.png');
meta.editor.tbox = await box(ed, '.tbox');
meta.editor.stage = await box(ed, '#view');
await ed.click('[data-tool="text"]'); // tool off: the edited preview
await ed.click('#dlBtn');
await ed.waitForTimeout(400);
await shot(ed, 'editor-menu.png');
meta.editor.menu = await box(ed, '#dlMenu');
meta.editor.gif = await box(ed, '#dlMenu [data-fmt="gif"]');
await ed.close();

// 4. A second recording (docs page) so the library has more than one, then the library in dark.
await h.sw.evaluate(() => chrome.storage.sync.set({ countdown: 0 }));
const docs = await open(DOCS);
await h.clickAction(docs);
const pop2 = await h.popup(docs);
await pop2.click('#start');
await h.waitState(s => s?.state === 'recording', 20000);
await docs.bringToFront();
for (let i = 0; i < 8; i++) { await docs.mouse.wheel(0, 120); await sleep(250); }
await sleep(1500);
await stop();
const lib = await h.ctx.newPage();
await lib.emulateMedia({ colorScheme: 'dark' });
await lib.goto(h.url('library.html'));
await lib.waitForTimeout(1000);
await shot(lib, 'library.png');
meta.library = { cards: await box(lib, '.grid, #grid, main') };

fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
await h.ctx.close();
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
fs.rmSync(path.join(work, 'profile'), { recursive: true, force: true });
console.log('wrote', fs.readdirSync(out).length, 'files to', out);
