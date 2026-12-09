// Renders marketing/icon-preview.png: the toolbar glyph at real size on mock light and dark
// toolbars (1x and 2x), and the app icon at every size, to check them before shipping.
import { chromium } from 'playwright';
import { readFileSync } from 'fs';
const b64 = f => `data:image/png;base64,${readFileSync(`extension/icons/${f}`).toString('base64')}`;
const bar = (bg, fg, file, scale) => `<div class="bar" style="background:${bg};color:${fg}">
  <span class="url" style="background:${bg === '#ffffff' ? '#e9eef6' : bg === '#dee3eb' ? '#ffffff' : '#282828'}">example.com</span>
  <img src="${b64(`toolbar-${file}-${scale === 2 ? 32 : 16}.png`)}" style="width:16px;height:16px"><span class="lbl">${scale}x</span></div>`;
const html = `<style>body{margin:0;padding:24px;font:13px system-ui;background:#f6f8fc;width:752px}
.bar{display:flex;align-items:center;gap:12px;height:40px;padding:0 12px;border-radius:8px;margin-bottom:10px}
.url{flex:1;height:28px;border-radius:14px;display:flex;align-items:center;padding:0 12px;opacity:.9}
.lbl{width:24px;opacity:.6}.apps{display:flex;gap:24px;align-items:flex-end;margin-top:20px}
.apps div{text-align:center;color:#444}.apps .dark{background:#202124;color:#ccc;padding:12px;border-radius:8px}</style>
${bar('#ffffff', '#1f1f1f', 'light', 1)}${bar('#dee3eb', '#1f1f1f', 'light', 2)}
${bar('#3c3c3c', '#e3e3e3', 'dark', 1)}${bar('#202124', '#e3e3e3', 'dark', 2)}
<div class="apps">${[16, 32, 48, 128].map(s => `<div><img src="${b64(`icon${s}.png`)}" width="${s}"><br>${s}</div>`).join('')}
<div class="dark"><img src="${b64('icon128.png')}" width="128"><br>dark</div></div>`;
const br = await chromium.launch();
const p = await br.newPage({ deviceScaleFactor: 2, viewport: { width: 800, height: 420 } });
await p.setContent(html);
await p.screenshot({ path: 'marketing/icon-preview.png', fullPage: true });
await br.close();
console.log('marketing/icon-preview.png');
