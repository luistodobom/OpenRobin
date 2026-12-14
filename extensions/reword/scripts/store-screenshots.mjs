// Chrome Web Store listing screenshots (1280×800) of the real extension.
// Usage: node scripts/store-screenshots.mjs [--reuse]  →  marketing/screenshots/*.png
//   Captures with scripts/capture.mjs (Chrome + Gemini Nano), then composes the four images.
//   --reuse composes again from the last capture in test/.store-shots/.
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { captureAll, W, H } from './capture.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
const tmp = path.join(root, 'test', '.store-shots');
fs.mkdirSync(out, { recursive: true });
// --reuse: compose from an earlier capture (test/.store-shots/, or dist/demo-video/assets/ from npm run video)
const reuse = process.argv.includes('--reuse');
if (reuse && !fs.existsSync(path.join(tmp, 'meta.json'))) fs.cpSync(path.join(root, 'dist', 'demo-video', 'assets'), tmp, { recursive: true });
if (!reuse) await captureAll({ out: tmp, dpr: 2 });
const img = f => `data:image/png;base64,${fs.readFileSync(path.join(tmp, f)).toString('base64')}`;

const browser = await chromium.launch();
const pg = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
async function compose(name, html) {
  await pg.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: ${W}px; height: ${H}px; overflow: hidden; position: relative; font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
    .abs { position: absolute; }
    .shadow { border-radius: 10px; box-shadow: 0 12px 40px rgba(0,0,0,.28), 0 0 0 1px rgba(0,0,0,.08); }
  </style></head><body>${html}</body></html>`);
  await pg.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
  await pg.screenshot({ path: path.join(out, name) });
}

// 1. Underlines and the suggestion card, as you type.
await compose('1-check.png', `<img class="abs" style="left:0;top:0;width:1280px;height:800px" src="${img('compose-card.png')}">`);
// 2. The panel in dark mode: every suggestion, Accept all, rewrites, AI writing.
await compose('2-rewrite.png', `<img class="abs" style="left:0;top:0;width:1280px;height:800px" src="${img('compose-panel-dark.png')}">`);
// 3. A French page translated to English, side by side, with the popup that started it.
await compose('3-translate.png', `<img class="abs" style="left:0;top:0;width:1280px;height:800px" src="${img('wiki-translated.png')}">
  <img class="abs shadow" style="top:72px;right:24px;width:340px" src="${img('popup.png')}">`);
// 4. A PDF translated with its layout kept: original and Spanish side by side.
const pageW = 430;
await compose('4-documents.png', `<div class="abs" style="inset:0;background:#f1f3f4"></div>
  <div class="abs" style="left:0;right:0;top:34px;text-align:center;font-size:26px;font-weight:600;color:#1f1f1f;letter-spacing:-.01em">Documents translated on your computer, layout kept</div>
  <div class="abs" style="left:0;right:0;top:76px;text-align:center;font-size:16px;color:#5f6368">PDF · Word · PowerPoint · Excel · OpenDocument · EPUB · subtitles</div>
  ${[['brochure-en.png', 'brochure.pdf'], ['brochure-es.png', 'brochure (Spanish).pdf']].map(([f, label], i) => `
    <div class="abs" style="left:${W / 2 - pageW - 30 + i * (pageW + 60)}px;top:124px;width:${pageW}px">
      <img style="width:${pageW}px;display:block;border-radius:4px;box-shadow:0 4px 18px rgba(0,0,0,.18),0 0 0 1px rgba(0,0,0,.06)" src="${img(f)}">
      <div style="margin-top:12px;text-align:center;font-size:14px;color:#444746">${label}</div>
    </div>`).join('')}
  <div class="abs" style="left:${W / 2 - 22}px;top:360px;width:44px;height:44px;border-radius:50%;background:#0b57d0;display:grid;place-items:center;box-shadow:0 4px 12px rgba(11,87,208,.35)">
    <svg width="24" height="24" viewBox="0 0 24 24"><path d="M12 4l-1.4 1.4 5.6 5.6H4v2h12.2l-5.6 5.6L12 20l8-8z" fill="#fff"/></svg></div>`);

await browser.close();
console.log('wrote', fs.readdirSync(out).join(', '));
