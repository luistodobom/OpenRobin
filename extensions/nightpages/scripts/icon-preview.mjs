// Renders marketing/icon-preview.png: toolbar glyphs (on and off) on light, tinted and dark
// toolbars, and the app icon at every size on light and dark backgrounds.
import { chromium } from 'playwright';
import fs from 'fs';
const d = process.cwd() + '/extension/icons/';
const img = f => `data:image/png;base64,${fs.readFileSync(d + f).toString('base64')}`;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 520, height: 260 }, deviceScaleFactor: 2 });
const bar = (bg, s) => `<div style="background:${bg};padding:10px;display:flex;gap:16px;align-items:center"><img src="${img(`toolbar-${s}-16.png`)}" width=16><img src="${img(`toolbar-${s}-32.png`)}" width=16><img src="${img(`toolbar-${s}-off-16.png`)}" width=16><img src="${img(`toolbar-${s}-off-32.png`)}" width=16><img src="${img(`toolbar-${s}-32.png`)}" width=32></div>`;
await p.setContent(`<body style="margin:0;font:12px system-ui">${bar('#fff','light')}${bar('#dee3eb','light')}${bar('#35363a','dark')}<div style="display:flex;gap:12px;padding:10px;background:#f2f2f2;align-items:end">${[16,32,48,128].map(s=>`<img src="${img(`icon${s}.png`)}" width=${s}>`).join('')}</div><div style="display:flex;gap:12px;padding:10px;background:#202124;align-items:end">${[16,32,48,128].map(s=>`<img src="${img(`icon${s}.png`)}" width=${s}>`).join('')}</div></body>`);
await p.screenshot({ path: 'marketing/icon-preview.png', fullPage: true }); await b.close();
