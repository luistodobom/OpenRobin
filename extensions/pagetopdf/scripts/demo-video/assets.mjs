// Real screenshots of the extension for the demo video (step 1 of 2).
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/*.png + meta.json
// Then:  node scripts/demo-video/render.mjs  →  marketing/demo-video.mp4
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const out = path.join(work, 'assets');
const ext = path.join(work, 'ext');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>']; // headless has no toolbar click to grant activeTab
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));

const ARTICLE = 'https://en.wikipedia.org/wiki/Lighthouse';
const DOCS = 'https://docs.python.org/3/tutorial/introduction.html';
const W = 1280, H = 800, DPR = 2;
const meta = { W, H, DPR };
const shot = (pg, name, opts = {}) => pg.screenshot({ path: path.join(out, name), ...opts });

const ctx = await chromium.launchPersistentContext(path.join(work, 'profile'), {
  channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: DPR,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;
await sw.evaluate(() => chrome.storage.sync.set({ autoDownload: 'none', marginMm: 6, pdfHeader: false, pdfFooter: true, smartSplit: true, textLayer: true, activeLinks: true }));

async function capture(url, before) {
  const pg = await ctx.newPage();
  await pg.goto(url, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(800);
  if (before) await before(pg);
  await pg.bringToFront();
  const id = await sw.evaluate(async u => {
    const [t] = await chrome.tabs.query({ url: u + '*' });
    return globalThis.ptpCapture(t.id, { scrollDelay: 250 });
  }, pg.url().split('#')[0]);
  await new Promise(r => setTimeout(r, 1500));
  for (const p of ctx.pages()) if (p.url().includes('result.html')) await p.close();
  return { id, pg };
}
async function viewer(id, { panel = true } = {}) {
  const pg = await ctx.newPage();
  await pg.goto(E(`result.html?id=${id}`));
  await pg.waitForFunction(() => window.ptp);
  await pg.waitForTimeout(1500);
  const closed = await pg.locator('#panel').evaluate(el => el.classList.contains('closed'));
  if (closed === panel) await pg.click('#panelBtn');
  await pg.waitForTimeout(500);
  return pg;
}
const box = async (pg, sel) => { const b = await pg.locator(sel).first().boundingBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };

// 1. The article: the visible screen, and the top of the full page for the scrolling shot.
const art = await capture(ARTICLE);
await art.pg.bringToFront();
await art.pg.evaluate(() => scrollTo(0, 0));
await art.pg.waitForTimeout(400);
await shot(art.pg, 'page-view.png');
const fullH = await art.pg.evaluate(() => document.documentElement.scrollHeight);
meta.pageFullH = Math.min(fullH, 7000);
await shot(art.pg, 'page-full.png', { fullPage: true, clip: { x: 0, y: 0, width: W, height: meta.pageFullH } });
meta.pageTitle = await art.pg.title();

// 2. Popup: idle, then the busy ring at several percentages (same DOM the popup uses).
const pop = await ctx.newPage();
await pop.addInitScript(u => {
  const q = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = info => info?.active ? q({ url: u }) : q(info);
}, art.pg.url().split('#')[0]);
await pop.setViewportSize({ width: 340, height: 600 });
await pop.goto(E('popup.html'));
await pop.waitForTimeout(800);
const popH = await pop.evaluate(() => document.body.scrollHeight);
await pop.setViewportSize({ width: 340, height: popH });
await shot(pop, 'popup-idle.png');
meta.popup = { w: 340, h: popH, capture: await box(pop, '#capture') };
await pop.evaluate(() => {
  for (const id of ['idle', 'error']) document.getElementById(id).hidden = true;
  document.getElementById('busy').hidden = false;
  document.querySelector('.ring circle.val').style.transition = 'none';
});
const busyH = await pop.evaluate(() => document.body.scrollHeight);
await pop.setViewportSize({ width: 340, height: busyH });
meta.popup.busyH = busyH;
for (let i = 0; i <= 20; i++) {
  const p = i / 20;
  await pop.evaluate(p => {
    const $ = id => document.getElementById(id);
    $('pct').textContent = `${Math.round(p * 100)}%`;
    $('ringVal').style.strokeDashoffset = String(326.7 * (1 - p));
    $('stage').textContent = p >= 1 ? 'Done!' : p > 0.96 ? 'Stitching…' : 'Capturing page…';
  }, p);
  await pop.waitForTimeout(60);
  await shot(pop, `popup-busy-${String(i).padStart(2, '0')}.png`);
}
await pop.close();

// 3. Viewer: top of the capture with the PDF panel, then scrolled to a page break.
let v = await viewer(art.id);
await shot(v, 'viewer-top.png');
meta.viewer = {
  dims: await box(v, '#dims'), smartSplit: await box(v, 'label:has(#smartSplit)'),
  textLayer: await box(v, 'label:has(#textLayer)'), download: await box(v, '#dlPdf'),
  pageCount: await v.locator('#pageCount').textContent(),
};
const brk = await v.evaluate(() => {
  const l = document.querySelector('#overlay .pb-line');
  const stage = document.getElementById('stage');
  const r = l.getBoundingClientRect(), s = stage.getBoundingClientRect();
  stage.scrollTop += r.top - s.top - s.height / 2;
  return true;
});
await v.waitForTimeout(500);
await shot(v, 'viewer-break.png');
meta.viewer.breakLine = await box(v, '#overlay .pb-line');
meta.viewer.breakPill = await box(v, '#overlay .pb-pill');

// 4. The PDF the viewer exports (smart split, searchable text, links, URL footer).
const pdfB64 = await v.evaluate(async () => {
  const { getSettings } = await import('../lib/settings.js');
  const { exportPDF } = await import('../lib/export.js');
  const blob = await exportPDF(await window.ptp.getRec(), await getSettings());
  const b = new Uint8Array(await blob.arrayBuffer()); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
});
fs.writeFileSync(path.join(work, 'lighthouse.pdf'), Buffer.from(pdfB64, 'base64'));
await v.close();
execFileSync('python3', [path.join(here, 'pdf-assets.py'), path.join(work, 'lighthouse.pdf'), out], { stdio: 'inherit' });

// 5. Draw on a docs page: one screenshot after each shape.
const doc = await capture(DOCS);
v = await viewer(doc.id, { panel: false });
await v.click('#editBtn');
const tip = v.locator('#tipClose'); if (await tip.isVisible()) await tip.click();
await v.waitForTimeout(300);
await shot(v, 'draw-0.png');
const drags = [
  ['highlight', 370, 446, 1026, 466],
  ['rect', 360, 590, 1140, 688],
  ['arrow', 1215, 470, 1150, 590],
  ['redact', 364, 358, 1132, 404],
];
meta.draw = { steps: [], tools: {} };
for (const [tool] of drags) meta.draw.tools[tool] = await box(v, `[data-tool="${tool}"]`);
for (const [i, [tool, x1, y1, x2, y2]] of drags.entries()) {
  await v.click(`[data-tool="${tool}"]`);
  await v.mouse.move(x1, y1); await v.mouse.down();
  await v.mouse.move(x2, y2, { steps: 8 }); await v.mouse.up();
  await v.waitForTimeout(300);
  await v.click('[data-tool="select"]'); // deselect, so no handles show
  await v.mouse.click(5, 790).catch(() => {});
  await v.waitForTimeout(300);
  await shot(v, `draw-${i + 1}.png`);
  meta.draw.steps.push({ tool, x1, y1, x2, y2 });
}
await v.close();

fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
await ctx.close();
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
console.log('wrote', fs.readdirSync(out).length, 'files to', out);
