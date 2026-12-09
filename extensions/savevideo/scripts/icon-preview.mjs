// Renders marketing/icon-preview.png: the store icon at every size and the toolbar
// button (with the found-videos badge) on mock light and dark toolbars, at real size.
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const I = f => 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'extension', 'icons', f)).toString('base64');
const row = (bg, fg, omni, tb) => `
  <div class="row" style="background:${bg}">
    <img src="${I('icon128.png')}" width="128"><img src="${I('icon48.png')}" width="48">
    <img src="${I('icon32.png')}" width="32"><img src="${I('icon16.png')}" width="16">
    <img src="${I('icon16.png')}" width="64" style="image-rendering:pixelated">
    <div class="bar" style="background:${omni}">
      <div class="omni" style="background:${bg};color:${fg}">archive.org/details/sintel</div>
      <div class="btn"><img src="${I(tb)}" width="16"><span class="badge" style="box-shadow:0 0 0 1.5px ${omni}">2</span></div>
      <div class="btn"><img src="${I(tb)}" width="16"></div>
      <img src="${I(tb)}" width="64" style="image-rendering:pixelated">
    </div>
  </div>`;
const html = `<body style="margin:0;font:12px system-ui">
<style>.row{display:flex;align-items:center;gap:28px;padding:20px 28px}
.bar{display:flex;align-items:center;gap:14px;padding:8px 14px;border-radius:10px;margin-left:12px}
.omni{width:170px;height:28px;border-radius:14px;display:flex;align-items:center;padding:0 12px}
.btn{position:relative;width:28px;height:28px;display:grid;place-items:center;border-radius:50%}
.badge{position:absolute;right:-6px;bottom:-3px;background:#0b57d0;color:#fff;font-size:9px;font-weight:700;border-radius:6px;padding:0 3px;height:12px;line-height:12px}</style>
${row('#ffffff', '#1f1f1f', '#eef1f5', 'toolbar-light-16.png')}
${row('#202124', '#e8eaed', '#35363a', 'toolbar-dark-16.png')}
</body>`;
const b = await chromium.launch({ channel: 'chromium' });
const pg = await b.newPage({ viewport: { width: 900, height: 200 }, deviceScaleFactor: 2 });
await pg.setContent(html);
await pg.waitForTimeout(300);
const h = await pg.evaluate(() => document.body.scrollHeight);
const w = await pg.evaluate(() => Math.max(...[...document.querySelectorAll('.row')].map(r => r.scrollWidth)));
await pg.setViewportSize({ width: w, height: h });
await pg.screenshot({ path: path.join(root, 'marketing', 'icon-preview.png') });
await b.close();
console.log('wrote marketing/icon-preview.png');
